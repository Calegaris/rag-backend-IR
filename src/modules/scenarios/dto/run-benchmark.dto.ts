import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';
import { EvaluationMode } from '../validator/validator.types';

export class RunBenchmarkDto {
  @IsOptional()
  @IsString()
  projectName?: string;

  @IsOptional()
  @IsString()
  knowledgeBaseId?: string;

  @IsOptional()
  @IsString()
  rawMarkdown?: string;

  @IsOptional()
  @IsBoolean()
  enableSemantic?: boolean;

  @IsOptional()
  @IsString()
  @IsIn(['DETERMINISTIC_ONLY', 'LLM_NO_RAG', 'HYBRID_RAG'])
  evaluationMode?: EvaluationMode;

  @IsOptional()
  @IsString()
  label?: string;
}
