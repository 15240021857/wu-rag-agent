import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiCreatedData,
  ApiOkData,
  ApiOkEmpty,
  ApiOkPage,
  ApiStandardErrors,
} from '../../../common/swagger/api-response.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { CurrentUser } from '../../auth/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../auth/decorators/permissions.decorator.js';
import { AgentDraftDto, AgentQueryDto, AgentView } from './dto/agent.dto.js';
import { AgentService } from './agent.service.js';

@ApiTags('智能体管理')
@ApiStandardErrors()
@Controller('rag/agents')
export class AgentController {
  constructor(private readonly agentService: AgentService) {}

  @Get()
  @RequirePermissions('rag:agent:query')
  @ApiOperation({ summary: '智能体分页', operationId: 'listAgents' })
  @ApiOkPage(AgentView)
  findPage(@CurrentUser() user: AuthUser, @Query() query: AgentQueryDto) {
    return this.agentService.findPage(user, query);
  }

  @Get(':id')
  @RequirePermissions('rag:agent:query')
  @ApiOperation({ summary: '智能体详情', operationId: 'getAgent' })
  @ApiOkData(AgentView)
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.agentService.findOne(user, id);
  }

  @Post()
  @RequirePermissions('rag:agent:create')
  @ApiOperation({ summary: '创建智能体草稿', operationId: 'createAgent' })
  @ApiCreatedData(AgentView)
  create(@CurrentUser() user: AuthUser, @Body() dto: AgentDraftDto) {
    return this.agentService.create(user, dto);
  }

  @Put(':id')
  @RequirePermissions('rag:agent:update')
  @ApiOperation({ summary: '保存智能体草稿', operationId: 'saveAgentDraft' })
  @ApiOkData(AgentView)
  saveDraft(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AgentDraftDto,
  ) {
    return this.agentService.saveDraft(user, id, dto);
  }

  @Post(':id/publish')
  @RequirePermissions('rag:agent:publish')
  @ApiOperation({ summary: '发布智能体', operationId: 'publishAgent' })
  @ApiOkData(AgentView)
  publish(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.agentService.publish(user, id);
  }

  @Post(':id/disable')
  @RequirePermissions('rag:agent:publish')
  @ApiOperation({ summary: '停用智能体', operationId: 'disableAgent' })
  @ApiOkData(AgentView)
  disable(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.agentService.disable(user, id);
  }

  @Post(':id/enable')
  @RequirePermissions('rag:agent:publish')
  @ApiOperation({ summary: '启用智能体', operationId: 'enableAgent' })
  @ApiOkData(AgentView)
  enable(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.agentService.enable(user, id);
  }

  @Post(':id/default')
  @RequirePermissions('rag:agent:publish')
  @ApiOperation({ summary: '设为企业默认智能体', operationId: 'setDefaultAgent' })
  @ApiOkData(AgentView)
  setDefault(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.agentService.setDefault(user, id);
  }

  @Delete(':id')
  @RequirePermissions('rag:agent:delete')
  @ApiOperation({ summary: '删除智能体', operationId: 'deleteAgent' })
  @ApiOkEmpty()
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.agentService.remove(user, id);
  }
}
