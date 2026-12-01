export interface AppConfig {
  port: number;
  databaseUrl: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  ragBaseUrl: string;
  ossRegion: string;
  ossBucket: string;
  ossAccessKeyId: string;
  ossAccessKeySecret: string;
  ossPublicEndpoint: string;
  ossInternalEndpoint: string;
  ossSignIngestSeconds: number;
  ossSignPreviewSeconds: number;
}

export function configuration(): AppConfig {
  const parsedPort = Number(process.env.PORT ?? 3000);
  const ingestSeconds = Number(process.env.OSS_SIGN_INGEST_SECONDS ?? 1800);
  const previewSeconds = Number(process.env.OSS_SIGN_PREVIEW_SECONDS ?? 600);

  return {
    port: Number.isFinite(parsedPort) ? parsedPort : 3000,
    databaseUrl: process.env.DATABASE_URL ?? '',
    jwtSecret: process.env.JWT_SECRET ?? '',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
    ragBaseUrl: process.env.RAG_BASE_URL ?? 'http://127.0.0.1:8001',
    ossRegion: process.env.OSS_REGION ?? '',
    ossBucket: process.env.OSS_BUCKET ?? '',
    ossAccessKeyId: process.env.OSS_ACCESS_KEY_ID ?? '',
    ossAccessKeySecret: process.env.OSS_ACCESS_KEY_SECRET ?? '',
    ossPublicEndpoint: process.env.OSS_PUBLIC_ENDPOINT ?? '',
    ossInternalEndpoint: process.env.OSS_INTERNAL_ENDPOINT ?? '',
    ossSignIngestSeconds: Number.isFinite(ingestSeconds) ? ingestSeconds : 1800,
    ossSignPreviewSeconds: Number.isFinite(previewSeconds) ? previewSeconds : 600,
  };
}
