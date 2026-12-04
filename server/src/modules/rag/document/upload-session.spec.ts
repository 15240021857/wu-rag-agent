import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createUpload,
  mergeUpload,
  openUpload,
  removeUpload,
  saveChunk,
  uploadComplete,
} from './upload-session.js';

const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((id) => removeUpload(id)));
});

describe('upload session', () => {
  it('keeps received indexes and merges them back in order', async () => {
    const meta = await createUpload(
      {
        userId: 'u1',
        knowledgeId: 'kb1',
        fileName: '手册.pdf',
        fileType: 'pdf',
        fileSize: 6,
      },
      4,
    );
    created.push(meta.uploadId);
    await saveChunk(meta, 1, Buffer.from('ef'));
    await saveChunk(meta, 0, Buffer.from('abcd'));

    const reopened = await openUpload(meta.uploadId);
    expect(reopened?.received).toEqual([0, 1]);
    expect(await uploadComplete(meta)).toBe(true);
    expect(await readFile(await mergeUpload(meta))).toEqual(Buffer.from('abcdef'));
  });

  it('ignores an upload id that was never created', async () => {
    expect(await openUpload('not-a-uuid')).toBeNull();
  });
});
