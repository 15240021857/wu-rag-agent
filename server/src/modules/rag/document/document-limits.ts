/** 上传大小。10MB 及以下一次提交；更大的先切片，完成后再入库。上限 120MB。 */
export const DIRECT_UPLOAD_BYTES = 10 * 1024 * 1024;
export const UPLOAD_CHUNK_BYTES = 5 * 1024 * 1024;
export const MAX_DOCUMENT_BYTES = 120 * 1024 * 1024;
