import { Module } from '@nestjs/common';
import { KnowledgeModule } from '../knowledge/knowledge.module.js';
import { DocumentController } from './document.controller.js';
import { DocumentUploadController } from './document-upload.controller.js';
import { DocumentService } from './document.service.js';
import { DocumentUploadService } from './document-upload.service.js';
import { IngestQueue } from './ingest.queue.js';
import { OssService } from './oss.service.js';

@Module({
  imports: [KnowledgeModule],
  controllers: [DocumentUploadController, DocumentController],
  providers: [DocumentService, DocumentUploadService, IngestQueue, OssService],
})
export class DocumentModule {}
