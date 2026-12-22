import { IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { EvaluationMode } from '../validator/validator.types';

export class ValidateScenarioDto {
  @IsString({ message: 'rawMarkdown debe ser una cadena de texto' })
  @IsNotEmpty({ message: 'rawMarkdown no puede estar vacío' })
  rawMarkdown: string;

  @IsOptional()
  @IsBoolean({ message: 'enableSemantic debe ser un valor booleano' })
  enableSemantic?: boolean;

  @IsOptional()
  @IsString()
  @IsIn(['DETERMINISTIC_ONLY', 'LLM_NO_RAG', 'HYBRID_RAG'])
  evaluationMode?: EvaluationMode;

  @IsOptional()
  @IsString({ message: 'projectName debe ser una cadena de texto' })
  projectName?: string;

  @IsOptional()
  @IsString({ message: 'knowledgeBaseId debe ser una cadena de texto' })
  knowledgeBaseId?: string;

  @IsOptional()
  @IsString()
  label?: string;
}
