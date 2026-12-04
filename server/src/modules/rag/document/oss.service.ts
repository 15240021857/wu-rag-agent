import { BadGatewayException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OSS from 'ali-oss';
import type { AppConfig } from '../../../config/configuration.js';

/**
 * 文档在私有桶里的位置。库里只存这串键。
 * 签名地址会过期，不能写进数据库。
 */
export function documentObjectKey(
  knowledgeId: string,
  documentId: string,
  fileType: string,
) {
  return `rag/${knowledgeId}/${documentId}/source.${fileType}`;
}

@Injectable()
export class OssService {
  /** 上传、读取、删除。本机开发时它的 Endpoint 也填外网。 */
  private storage: OSS | undefined;
  /** 签名必须用外网 Endpoint，否则地址的主机名是内网，MinerU 和浏览器打不开。 */
  private signer: OSS | undefined;
  private readonly ingestSeconds: number;
  private readonly previewSeconds: number;

  constructor(private readonly config: ConfigService<AppConfig, true>) {
    this.ingestSeconds = config.get('ossSignIngestSeconds', { infer: true });
    this.previewSeconds = config.get('ossSignPreviewSeconds', { infer: true });
  }

  /** 把上传文件的字节放进私有桶。contentType 要写对，浏览器预览 PDF 时才认。 */
  async put(objectKey: string, body: Buffer | NodeJS.ReadableStream, contentType: string) {
    await this.storageClient().put(objectKey, body, {
      headers: { 'Content-Type': contentType },
    });
  }

  /** docx、xlsx、csv、文本预览：鉴权后由 Nest 把原文字节读出来交给前端。 */
  async read(objectKey: string): Promise<Buffer> {
    const result = await this.storageClient().get(objectKey);
    const content: unknown = result.content;
    if (Buffer.isBuffer(content)) return content;
    if (content instanceof Uint8Array) return Buffer.from(content);
    throw new BadGatewayException('文件读取失败');
  }

  async remove(objectKey: string) {
    await this.storageClient().delete(objectKey);
  }

  /**
   * 给 MinerU 的临时地址，默认 30 分钟。
   * 签名在本地用 AccessKey Secret 计算，不会先请求一次阿里云。
   */
  ingestUrl(objectKey: string) {
    return this.signerClient().signatureUrl(objectKey, {
      expires: this.ingestSeconds,
      method: 'GET',
    });
  }

  /**
   * 给 pdf.js 的临时地址，默认 10 分钟。
   * 上传时已经写过 Content-Type，签名里不能再覆盖 content-type，否则 OSS 返回 400。
   */
  previewUrl(objectKey: string) {
    return this.signerClient().signatureUrl(objectKey, {
      expires: this.previewSeconds,
      method: 'GET',
      response: {
        'content-disposition': 'inline',
      },
    });
  }

  /** 下载原文。对象键是 source.pdf，这里把响应文件名改回用户看到的名字。 */
  downloadUrl(objectKey: string, fileName: string) {
    return this.signerClient().signatureUrl(objectKey, {
      expires: this.previewSeconds,
      method: 'GET',
      response: {
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      },
    });
  }

  private storageClient() {
    this.storage ??= this.client(this.setting('ossInternalEndpoint'));
    return this.storage;
  }

  private signerClient() {
    this.signer ??= this.client(this.setting('ossPublicEndpoint'));
    return this.signer;
  }

  private client(endpoint: string) {
    return new OSS({
      region: this.setting('ossRegion'),
      bucket: this.setting('ossBucket'),
      accessKeyId: this.setting('ossAccessKeyId'),
      accessKeySecret: this.setting('ossAccessKeySecret'),
      endpoint,
      authorizationV4: true,
      secure: true,
    });
  }

  private setting(key: keyof AppConfig) {
    const value = this.config.get(key, { infer: true });
    if (typeof value !== 'string' || value.length === 0) {
      throw new BadGatewayException('请先配置 OSS');
    }
    return value;
  }
}
