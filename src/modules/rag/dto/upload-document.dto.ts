import { IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export const ALLOWED_UPLOAD_SCOPES = [
  'METODOLOGIA',
  'DOCUMENTACION_GENERAL',
  'ESCENARIOS_REF',
  'LEL_DOMINIO',
] as const;

export type UploadDocumentScope = (typeof ALLOWED_UPLOAD_SCOPES)[number];

export class UploadDocumentBodyDto {
  @IsString()
  @IsIn(ALLOWED_UPLOAD_SCOPES)
  scope: UploadDocumentScope;

  @IsOptional()
  @IsString()
  knowledgeBaseId?: string;

  @IsOptional()
  @IsString()
  projectName?: string;

  @IsOptional()
  @IsString()
  title?: string;
}

export class IngestTextDocumentDto {
  @IsString()
  @IsNotEmpty()
  title: string;

  @IsString()
  @IsIn(ALLOWED_UPLOAD_SCOPES)
  scope: UploadDocumentScope;

  @IsString()
  @IsNotEmpty()
  content: string;

  @IsOptional()
  @IsString()
  knowledgeBaseId?: string;

  @IsOptional()
  @IsString()
  projectName?: string;

  @IsOptional()
  @IsString()
  @IsIn(['md', 'txt'])
  sourceFormat?: 'md' | 'txt';
}
