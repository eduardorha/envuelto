import { ChangeRequestCleanupService } from './change-request-cleanup.service';

describe('ChangeRequestCleanupService', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('expires requests on start and every hour', () => {
    const expire = jest.fn().mockResolvedValue(0);
    const service = new ChangeRequestCleanupService({ expire } as never);

    service.onModuleInit();
    expect(expire).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(expire).toHaveBeenCalledTimes(2);

    service.onModuleDestroy();
    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(expire).toHaveBeenCalledTimes(2);
  });
});
