import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/index.js';
import { StoreUsersController } from './internal/store-users.controller.js';
import { StoresController } from './internal/stores.controller.js';
import { StoresService } from './internal/stores.service.js';

// ADR-039: varias tiendas en una instalación, administradas por el admin de plataforma.
@Module({
  imports: [AuthModule],
  controllers: [StoresController, StoreUsersController],
  providers: [StoresService],
})
export class PlatformModule {}
