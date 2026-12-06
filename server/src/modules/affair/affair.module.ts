import { Module } from '@nestjs/common';
import { AffairController } from './affair.controller.js';
import { AffairService } from './affair.service.js';

@Module({
  controllers: [AffairController],
  providers: [AffairService],
})
export class AffairModule {}
