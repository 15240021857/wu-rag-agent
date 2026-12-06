import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ApiCreatedData,
  ApiOkData,
  ApiOkList,
  ApiStandardErrors,
} from '../../common/swagger/api-response.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { RequirePermissions } from '../auth/decorators/permissions.decorator.js';
import { AffairService } from './affair.service.js';
import {
  AffairApproverView,
  AffairDecideDto,
  AffairKindView,
  AffairPayloadDto,
  AffairQueryDto,
  AffairSummaryView,
  AffairView,
} from './dto/affair.dto.js';

@ApiTags('办事中心')
@ApiStandardErrors()
@RequirePermissions('affair:query')
@Controller('affairs')
export class AffairController {
  constructor(private readonly affairs: AffairService) {}

  @Get('kinds')
  @ApiOperation({ summary: '办事种类', operationId: 'listAffairKinds' })
  @ApiOkList(AffairKindView)
  kinds() {
    return this.affairs.kinds();
  }

  @Get('summary')
  @ApiOperation({ summary: '工作台办事数字', operationId: 'affairSummary' })
  @ApiOkData(AffairSummaryView)
  summary(@CurrentUser() user: AuthUser) {
    return this.affairs.summary(user);
  }

  @Get('approvers')
  @ApiOperation({ summary: '可选审批人', operationId: 'listAffairApprovers' })
  @ApiOkList(AffairApproverView)
  approvers(@CurrentUser() user: AuthUser) {
    return this.affairs.approvers(user);
  }

  @Get()
  @ApiOperation({ summary: '申请列表', operationId: 'listAffairs' })
  @ApiOkList(AffairView)
  list(@CurrentUser() user: AuthUser, @Query() query: AffairQueryDto) {
    return this.affairs.list(user, query);
  }

  @Get(':id')
  @ApiOperation({ summary: '申请详情', operationId: 'getAffair' })
  @ApiOkData(AffairView)
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.affairs.findOne(user, id);
  }

  @Post()
  @ApiOperation({ summary: '提交申请', operationId: 'createAffair' })
  @ApiCreatedData(AffairView, '已提交')
  create(@CurrentUser() user: AuthUser, @Body() dto: AffairPayloadDto) {
    return this.affairs.create(user, dto);
  }

  @Put(':id')
  @ApiOperation({ summary: '修改申请', operationId: 'updateAffair' })
  @ApiOkData(AffairView, '已提交')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AffairPayloadDto,
  ) {
    return this.affairs.update(user, id, dto);
  }

  @Post(':id/decide')
  @ApiOperation({ summary: '通过或驳回', operationId: 'decideAffair' })
  @ApiOkData(AffairView)
  decide(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AffairDecideDto,
  ) {
    return this.affairs.decide(user, id, dto.status);
  }
}
