import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ChangeRequestService } from './change-request.service';

@Injectable()
export class ChangeRequestCleanupService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(private readonly changes: ChangeRequestService) {}

  onModuleInit(): void {
    void this.changes.expire();
    this.timer = setInterval(() => void this.changes.expire(), 60 * 60 * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
