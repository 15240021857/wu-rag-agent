import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Query,
  HttpStatus,
  Param,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import {
  ApiExtraModels,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import {
  ApiOkData,
  ApiOkEmpty,
  ApiOkList,
  ApiStandardErrors,
} from '../../../common/swagger/api-response.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { CurrentUser } from '../../auth/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../auth/decorators/permissions.decorator.js';
import { ChatService } from './chat.service.js';
import {
  ChatMessageView,
  ChatOptionsView,
  ChatPayloadDto,
  MessageFeedbackDto,
  MessageTraceView,
  CitationView,
  ConversationDetailView,
  ConversationQueryDto,
  ConversationSummaryView,
} from './dto/chat.dto.js';

@ApiTags('知识库问答')
@ApiStandardErrors()
@Controller('rag')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Get('chat/agents')
  @RequirePermissions('rag:chat:query')
  @ApiOperation({ summary: '可提问的已发布智能体', operationId: 'listChatAgents' })
  @ApiOkData(ChatOptionsView)
  options(@CurrentUser() user: AuthUser) {
    return this.chatService.options(user);
  }

  @Get('conversations')
  @RequirePermissions('rag:chat:query')
  @ApiOperation({ summary: '我的对话', operationId: 'listConversations' })
  @ApiOkList(ConversationSummaryView)
  list(@CurrentUser() user: AuthUser, @Query() query: ConversationQueryDto) {
    return this.chatService.list(user, query.agentId, query.debug);
  }

  @Post('chat')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('rag:chat:query')
  @ApiOperation({ summary: '提问', operationId: 'sendChat' })
  @ApiProduces('text/event-stream')
  async ask(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChatPayloadDto,
    @Res() res: Response,
  ) {
    await this.chatService.ask(user, dto, res);
  }

  @Get('conversations/:id')
  @RequirePermissions('rag:chat:query')
  @ApiOperation({ summary: '对话详情', operationId: 'getConversation' })
  @ApiExtraModels(ChatMessageView, CitationView, MessageTraceView)
  @ApiOkData(ConversationDetailView)
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.chatService.findOne(user, id);
  }

  @Patch('messages/:id/feedback')
  @RequirePermissions('rag:chat:query')
  @ApiOperation({ summary: '评价一条助手回答', operationId: 'sendMessageFeedback' })
  @ApiOkData(ChatMessageView)
  feedback(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: MessageFeedbackDto,
  ) {
    return this.chatService.feedback(user, id, dto);
  }

  @Delete('conversations/:id')
  @RequirePermissions('rag:chat:query')
  @ApiOperation({ summary: '删除对话', operationId: 'deleteConversation' })
  @ApiOkEmpty()
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.chatService.remove(user, id);
  }
}
