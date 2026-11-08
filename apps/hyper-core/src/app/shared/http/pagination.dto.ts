import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';
export class PaginationDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(1000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
}
