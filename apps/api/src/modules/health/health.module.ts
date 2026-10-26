import { Module } from '@nestjs/common';
import { HealthController } from './internal/health.controller.js';

@Module({
  controllers: [HealthController],
})
export class HealthModule {}
