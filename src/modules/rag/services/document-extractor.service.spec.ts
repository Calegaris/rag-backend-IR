import { BadRequestException } from '@nestjs/common';
import { DocumentExtractorService } from './document-extractor.service';

describe('DocumentExtractorService', () => {
  let service: DocumentExtractorService;

  beforeEach(() => {
    service = new DocumentExtractorService();
  });

  it('should extract UTF-8 text from .md and .txt files', async () => {
    const mdResult = await service.extractFromBuffer(
      'reglas-nuevas.md',
      Buffer.from('# Título\r\nContenido con acentos: Noción.', 'utf-8'),
    );
    expect(mdResult.sourceFormat).toBe('md');
    expect(mdResult.defaultTitle).toBe('reglas-nuevas');
    expect(mdResult.text).toBe('# Título\nContenido con acentos: Noción.');

    const txtResult = await service.extractFromBuffer(
      'notas.txt',
      Buffer.from('Texto plano de investigación.', 'utf-8'),
    );
    expect(txtResult.sourceFormat).toBe('txt');
    expect(txtResult.defaultTitle).toBe('notas');
  });

  it('should reject unsupported extensions and empty buffers', async () => {
    await expect(
      service.extractFromBuffer('datos.xlsx', Buffer.from('abc')),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.extractFromBuffer('vacio.md', Buffer.alloc(0)),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.extractFromBuffer('espacios.txt', Buffer.from('   \n  ')),
    ).rejects.toThrow(BadRequestException);
  });
});
