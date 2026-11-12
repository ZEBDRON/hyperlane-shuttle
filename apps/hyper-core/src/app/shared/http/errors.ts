import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import { errorFields, FileLogger, requestRoute } from '../logging/file-logger';
@Catch()
export class JsonErrors implements ExceptionFilter {
  constructor(private readonly logger: FileLogger) {}

  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse();
    const request = host.switchToHttp().getRequest();
    const statusCode = error instanceof HttpException ? error.getStatus() : 500;
    if (statusCode >= 500) {
      this.logger.event('error', 'http_exception', {
        requestId: request.requestId, route: requestRoute(request.route?.path), status: statusCode,
        ...errorFields(error),
      });
    }
    const detail = error instanceof HttpException ? error.getResponse() : undefined;
    const message = statusCode >= 500
      ? 'Internal server error'
      : typeof detail === 'string' ? detail : (detail as { message?: string | string[] })?.message;
    response.status(statusCode).json({
      statusCode,
      ...(typeof (detail as { code?: unknown })?.code === 'string' ? { code: (detail as { code: string }).code } : {}),
      message: message ?? 'Request failed',
      requestId: request.requestId,
    });
  }
}
