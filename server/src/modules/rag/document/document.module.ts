import { Module } from '@nestjs/common';
import { KnowledgeModule } from '../knowledge/knowledge.module.js';
import { DocumentController } from './document.controller.js';
import { DocumentService } from './document.service.js';
import { IngestQueue } from './ingest.queue.js';
import { OssService } from './oss.service.js';

@Module({
  imports: [KnowledgeModule],
  controllers: [DocumentController],
  providers: [DocumentService, IngestQueue, OssService],
})
export class DocumentModule {}
