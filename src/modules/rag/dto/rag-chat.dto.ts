import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class RagChatHistoryMessageDto {
  @IsString()
  @IsIn(['user', 'assistant'])
  role: 'user' | 'assistant';

  @IsString()
  @IsNotEmpty()
  content: string;
}

export class RagChatDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  question: string;

  @IsOptional()
  @IsString()
  attachmentText?: string;

  @IsOptional()
  @IsString()
  attachmentName?: string;

  @IsOptional()
  @IsString()
  knowledgeBaseId?: string;

  @IsOptional()
  @IsString()
  projectName?: string;

  @IsOptional()
  @IsString()
  @IsIn(['ALL', 'BASE_DOCUMENTAL', 'MARCO_TEORICO', 'LEL'])
  scope?: 'ALL' | 'BASE_DOCUMENTAL' | 'MARCO_TEORICO' | 'LEL';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  topK?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => RagChatHistoryMessageDto)
  history?: RagChatHistoryMessageDto[];
}
