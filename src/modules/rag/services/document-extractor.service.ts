import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import * as path from 'path';

export type SupportedSourceFormat = 'md' | 'txt' | 'pdf' | 'docx';

export interface UploadedFilePayload {
  originalname: string;
  mimetype?: string;
  buffer: Buffer;
  size?: number;
}

export interface ExtractedDocumentContent {
  text: string;
  sourceFormat: SupportedSourceFormat;
  defaultTitle: string;
}

@Injectable()
export class DocumentExtractorService {
  private readonly logger = new Logger(DocumentExtractorService.name);

  resolveFormat(filename: string): SupportedSourceFormat {
    const ext = path.extname(filename || '').toLowerCase();
    if (ext === '.md' || ext === '.markdown') return 'md';
    if (ext === '.txt') return 'txt';
    if (ext === '.pdf') return 'pdf';
    if (ext === '.docx') return 'docx';
    throw new BadRequestException(
      `Formato de archivo no soportado ("${ext || 'sin extensión'}"). Formatos admitidos: .md, .txt, .pdf, .docx.`,
    );
  }

  async extractFromBuffer(
    filename: string,
    buffer: Buffer,
  ): Promise<ExtractedDocumentContent> {
    if (!buffer || buffer.length === 0) {
      throw new BadRequestException(
        `El archivo "${filename}" está vacío o no pudo leerse.`,
      );
    }

    const sourceFormat = this.resolveFormat(filename);
    const defaultTitle = path.basename(filename, path.extname(filename)).trim() || filename;
    let rawText = '';

    if (sourceFormat === 'md' || sourceFormat === 'txt') {
      rawText = buffer.toString('utf-8');
    } else if (sourceFormat === 'pdf') {
      rawText = await this.extractPdf(filename, buffer);
    } else if (sourceFormat === 'docx') {
      rawText = await this.extractDocx(filename, buffer);
    }

    const cleanedText = rawText.replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim();

    if (!cleanedText) {
      throw new BadRequestException(
        `No se pudo extraer texto legible de "${filename}". Si es un PDF escaneado como imagen, convertilo a texto/OCR o subí una versión con texto seleccionable.`,
      );
    }

    return {
      text: cleanedText,
      sourceFormat,
      defaultTitle,
    };
  }

  private async extractPdf(filename: string, buffer: Buffer): Promise<string> {
    try {
      // pdf-parse v2 exports PDFParse class
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { PDFParse } = require('pdf-parse');
      const parser = new PDFParse({ data: buffer });
      try {
        const result = await parser.getText();
        return typeof result?.text === 'string' ? result.text : '';
      } finally {
        if (typeof parser.destroy === 'function') {
          await parser.destroy();
        }
      }
    } catch (error: any) {
      this.logger.error(`Failed extracting PDF "${filename}"`, error);
      throw new BadRequestException(
        `No se pudo leer el archivo PDF "${filename}": ${error?.message || 'archivo corrupto o protegido con contraseña'}.`,
      );
    }
  }

  private async extractDocx(filename: string, buffer: Buffer): Promise<string> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mammoth = require('mammoth');
      const result = await mammoth.extractRawText({ buffer });
      return typeof result?.value === 'string' ? result.value : '';
    } catch (error: any) {
      this.logger.error(`Failed extracting DOCX "${filename}"`, error);
      throw new BadRequestException(
        `No se pudo leer el archivo DOCX "${filename}": ${error?.message || 'archivo inválido o dañado'}.`,
      );
    }
  }
}
