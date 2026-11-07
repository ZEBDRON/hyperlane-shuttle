import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
@Catch()
export class JsonErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse();
    const request = host.switchToHttp().getRequest();
    const statusCode = error instanceof HttpException ? error.getStatus() : 500;
    const detail = error instanceof HttpException ? error.getResponse() : undefined;
    const message = statusCode >= 500
      ? 'Internal server error'
      : typeof detail === 'string' ? detail : (detail as { message?: string | string[] })?.message;
    response.status(statusCode).json({
      statusCode,
      message: message ?? 'Request failed',
      requestId: request.requestId,
    });
  }
}
