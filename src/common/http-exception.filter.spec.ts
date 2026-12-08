import { BadGatewayException, HttpStatus } from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

describe('HttpExceptionFilter', () => {
  function createHost(acceptsHtml = true) {
    const request = {
      accepts: jest.fn().mockReturnValue(acceptsHtml ? 'html' : false),
      user: undefined,
    };
    const response = {
      headersSent: false,
      status: jest.fn().mockReturnThis(),
      render: jest.fn(),
      json: jest.fn(),
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as never;
    return { host, response };
  }

  it('shows the sanitized diagnostic for a bad gateway', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createHost();

    filter.catch(new BadGatewayException('SMTP authentication rejected (response 530).'), host);

    expect(response.status).toHaveBeenCalledWith(HttpStatus.BAD_GATEWAY);
    expect(response.render).toHaveBeenCalledWith('error', expect.objectContaining({
      status: HttpStatus.BAD_GATEWAY,
      message: 'SMTP authentication rejected (response 530).',
    }));
  });

  it('hides unexpected internal errors', () => {
    const filter = new HttpExceptionFilter();
    const { host, response } = createHost();

    filter.catch(new Error('secret implementation detail'), host);

    expect(response.status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(response.render).toHaveBeenCalledWith('error', expect.objectContaining({
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
    }));
  });
});
