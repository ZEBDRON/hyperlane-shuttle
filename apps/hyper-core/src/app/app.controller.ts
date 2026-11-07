import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { Database } from './shared/database/database.module';
@Controller('health')
export class AppController {
  constructor(private readonly database: Database) {}
  @Get('live') live() { return { status: 'ok' }; }
  @Get('ready') async ready() {
    try { await this.database.ping(); return { status: 'ready' }; }
    catch { throw new ServiceUnavailableException('Database unavailable'); }
  }
}
