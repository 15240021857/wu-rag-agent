import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiOkData, ApiStandardErrors } from '../../../common/swagger/api-response.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { CurrentUser } from '../../auth/decorators/current-user.decorator.js';
import { WorkbenchView } from './dto/workbench.dto.js';
import { WorkbenchService } from './workbench.service.js';

@ApiTags('工作台')
@ApiStandardErrors()
@Controller('rag/workbench')
export class WorkbenchController {
  constructor(private readonly workbenchService: WorkbenchService) {}

  @Get()
  @ApiOperation({ summary: '工作台指标', operationId: 'getWorkbench' })
  @ApiOkData(WorkbenchView)
  overview(@CurrentUser() user: AuthUser) {
    return this.workbenchService.overview(user);
  }
}
