import { open, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { UPLOAD_CHUNK_BYTES } from './document-limits.js';

/** 磁盘上的一次分片上传。只记下谁在传、文件有多大、哪些片已经到了。 */
export interface UploadMeta {
  uploadId: string;
  userId: string;
  knowledgeId: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  chunkSize: number;
  received: number[];
}

const ID_PATTERN = /^[0-9a-f-]{36}$/i;

export function uploadRoot(uploadId: string) {
  return join(tmpdir(), 'wu-rag-uploads', uploadId);
}

/** 新建一次上传，或按已有编号把没传完的记录读回来。编号对不上就当没有。 */
export async function openUpload(uploadId: string | undefined): Promise<UploadMeta | null> {
  if (!uploadId || !ID_PATTERN.test(uploadId)) return null;
  try {
    const raw = await readFile(join(uploadRoot(uploadId), 'meta.json'), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!isMeta(parsed) || parsed.uploadId !== uploadId) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 分配编号并写下 meta。入参是已经校验过的文件信息。返回这份记录。 */
export async function createUpload(
  input: Omit<UploadMeta, 'uploadId' | 'chunkSize' | 'received'>,
  chunkSize = UPLOAD_CHUNK_BYTES,
): Promise<UploadMeta> {
  const meta: UploadMeta = {
    ...input,
    uploadId: randomUUID(),
    chunkSize,
    received: [],
  };
  await writeMeta(meta);
  return meta;
}

/** 把一片写到磁盘并记进 received。同一片再传会覆盖，方便断点后续传。 */
export async function saveChunk(meta: UploadMeta, index: number, body: Buffer) {
  const root = uploadRoot(meta.uploadId);
  await mkdir(root, { recursive: true });
  await writeFile(join(root, `${index}.part`), body);
  if (!meta.received.includes(index)) {
    meta.received = [...meta.received, index].sort((left, right) => left - right);
    await writeMeta(meta);
  }
  return meta;
}

/** 按片序拼成一个文件。每次只读 1MB，避免把整份文件放进内存。 */
export async function mergeUpload(meta: UploadMeta) {
  const root = uploadRoot(meta.uploadId);
  const merged = join(root, 'merged');
  const output = await open(merged, 'w');
  const buffer = Buffer.alloc(1024 * 1024);
  try {
    for (let index = 0; index < chunkCount(meta); index += 1) {
      const input = await open(join(root, `${index}.part`), 'r');
      try {
        while (true) {
          const { bytesRead } = await input.read(buffer, 0, buffer.length, null);
          if (!bytesRead) break;
          let pending = buffer.subarray(0, bytesRead);
          while (pending.length) {
            const { bytesWritten } = await output.write(pending);
            pending = pending.subarray(bytesWritten);
          }
        }
      } finally {
        await input.close();
      }
    }
  } finally {
    await output.close();
  }
  return merged;
}

export async function removeUpload(uploadId: string) {
  if (!ID_PATTERN.test(uploadId)) return;
  await rm(uploadRoot(uploadId), { recursive: true, force: true });
}

/** 这一片应该有多少字节。最后一片更短。 */
export function expectedChunkSize(meta: UploadMeta, index: number) {
  const count = chunkCount(meta);
  if (index < 0 || index >= count) return 0;
  if (index < count - 1) return meta.chunkSize;
  const tail = meta.fileSize % meta.chunkSize;
  return tail === 0 ? meta.chunkSize : tail;
}

export function chunkCount(meta: UploadMeta) {
  return Math.ceil(meta.fileSize / meta.chunkSize);
}

/** 每一片都已落盘，且字节数和声明一致。 */
export async function uploadComplete(meta: UploadMeta) {
  const count = chunkCount(meta);
  for (let index = 0; index < count; index += 1) {
    try {
      const file = await stat(join(uploadRoot(meta.uploadId), `${index}.part`));
      if (file.size !== expectedChunkSize(meta, index)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function writeMeta(meta: UploadMeta) {
  const root = uploadRoot(meta.uploadId);
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'meta.json'), JSON.stringify(meta));
}

function isMeta(value: unknown): value is UploadMeta {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<UploadMeta>;
  return (
    typeof row.uploadId === 'string' &&
    typeof row.userId === 'string' &&
    typeof row.knowledgeId === 'string' &&
    typeof row.fileName === 'string' &&
    typeof row.fileType === 'string' &&
    typeof row.fileSize === 'number' &&
    typeof row.chunkSize === 'number' &&
    Array.isArray(row.received)
  );
}
