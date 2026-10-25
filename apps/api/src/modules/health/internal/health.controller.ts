import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  // /health/ready (con chequeo de la base) llega en 0A.4.
  @Get('live')
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
