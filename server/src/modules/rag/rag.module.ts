import { Module } from '@nestjs/common';
import { AgentModule } from './agent/agent.module.js';
import { ChatModule } from './chat/chat.module.js';
import { DocumentModule } from './document/document.module.js';
import { KnowledgeModule } from './knowledge/knowledge.module.js';
import { WorkbenchModule } from './workbench/workbench.module.js';

@Module({
  imports: [KnowledgeModule, DocumentModule, ChatModule, AgentModule, WorkbenchModule],
})
export class RagModule {}
