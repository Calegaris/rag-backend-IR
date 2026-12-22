import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LLMFactory } from '../llm/llm.factory';
import { ILLMProvider } from '../llm/llm.interface';
import { GeminiEmbeddingService } from '../llm/providers/gemini-embedding.service';
import { DocType } from './dto/rag-search.dto';
import { RagService } from './rag.service';
import { ChunkingService } from './services/chunking.service';
import { VectorStoreService } from './services/vector-store.service';

describe('RagService', () => {
  let ragService: RagService;
  let chunkingService: ChunkingService;
  let mockVectorStore: jest.Mocked<Partial<VectorStoreService>>;
  let mockEmbeddingService: jest.Mocked<Partial<GeminiEmbeddingService>>;
  let mockLLMProvider: jest.Mocked<ILLMProvider>;
  let mockLLMFactory: { getProvider: jest.Mock };
  let mockConfigService: { get: jest.Mock };

  const dummyVector = Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0));

  beforeEach(() => {
    chunkingService = new ChunkingService();

    mockVectorStore = {
      resolveKnowledgeBase: jest.fn().mockResolvedValue({
        id: 'kb-papers-2026',
        name: 'Papers 2026',
        isDefault: false,
      }),
      storeDocumentWithEmbeddings: jest
        .fn()
        .mockImplementation(async (params) => ({
          documentId: 'doc-mock-id',
          chunksStored: params.chunks.length,
        })),
      similaritySearch: jest.fn().mockResolvedValue([
        {
          id: 'emb-1',
          documentId: 'doc-1',
          documentTitle: 'Reglas de Episodios y Restricciones en Escenarios',
          docType: DocType.MARCO_TEORICO,
          content: '[Marco Teórico: ...] Los episodios deben redactarse en presente indicativo.',
          metadata: { sourceType: 'MARCO_TEORICO' },
          similarity: 0.89,
        },
      ]),
      getStats: jest.fn().mockResolvedValue({
        totalDocuments: 8,
        totalEmbeddings: 45,
        byType: {
          MARCO_TEORICO: { documents: 7, embeddings: 28 },
          LEL: { documents: 1, embeddings: 17 },
        },
      }),
    };

    mockEmbeddingService = {
      embedText: jest.fn().mockResolvedValue(dummyVector),
      embedBatch: jest
        .fn()
        .mockImplementation(async (texts: string[]) =>
          texts.map(() => dummyVector),
        ),
    };

    mockLLMProvider = {
      providerName: 'gemini',
      generateStructured: jest.fn().mockResolvedValue({
        answer: 'Según el Marco Teórico, se redactan en presente indicativo [Fuente 1].',
        citedSourceNumbers: [1],
        hasSufficientEvidence: true,
      }),
    };

    mockLLMFactory = {
      getProvider: jest.fn().mockReturnValue(mockLLMProvider),
    };

    mockConfigService = {
      get: jest.fn().mockImplementation((key: string) => {
        if (key === 'llm.model') return 'gemini-3.6-flash';
        return undefined;
      }),
    };

    ragService = new RagService(
      chunkingService,
      mockVectorStore as unknown as VectorStoreService,
      mockEmbeddingService as unknown as GeminiEmbeddingService,
      mockLLMFactory as unknown as LLMFactory,
      mockConfigService as unknown as ConfigService,
    );
  });

  describe('ingestCorpus', () => {
    it('should ingest all 7 Marco Teórico files and the 17 symbols from 02-lel-normalizado.md', async () => {
      const response = await ragService.ingestCorpus(
        { projectName: 'Gestión de Documentos en Juzgado' },
        'override-key',
      );

      expect(response.status).toBe('ok');
      expect(response.projectName).toBe('Gestión de Documentos en Juzgado');
      expect(response.marcoTeoricoFilesProcessed).toBe(7);
      expect(response.marcoTeoricoChunksCount).toBeGreaterThanOrEqual(20);
      expect(response.lelSymbolsCount).toBe(17);
      expect(response.totalEmbeddingsStored).toBe(
        response.marcoTeoricoChunksCount + response.lelSymbolsCount,
      );
      expect(mockVectorStore.storeDocumentWithEmbeddings).toHaveBeenCalledTimes(
        8,
      );
    });
  });

  describe('ingestLel', () => {
    it('should chunk, embed, and store custom project LEL markdown', async () => {
      const lelMarkdown = `
### Símbolo Nº 1: Cajero
- **Tipo**: Sujeto
- **Noción**: Empleado que cobra trámites en ventanilla.
- **Impacto**: Registra pagos y entrega comprobantes.
`;

      const result = await ragService.ingestLel({
        projectName: 'Municipalidad',
        lelMarkdown,
      });

      expect(result.status).toBe('ok');
      expect(result.projectName).toBe('Municipalidad');
      expect(result.lelSymbolsCount).toBe(1);
      expect(result.embeddingsStored).toBe(1);
    });

    it('should throw BadRequestException if no LEL symbols can be parsed', async () => {
      await expect(
        ragService.ingestLel({
          projectName: 'Proyecto Vacío',
          lelMarkdown: 'Texto libre sin formato de símbolos LEL.',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('search', () => {
    it('should vectorize query and return similarity results', async () => {
      const result = await ragService.search({
        query: 'reglas de verbos débiles en episodios',
        type: DocType.MARCO_TEORICO,
        topK: 3,
      });

      expect(mockEmbeddingService.embedText).toHaveBeenCalledWith(
        'reglas de verbos débiles en episodios',
        undefined,
      );
      expect(mockVectorStore.similaritySearch).toHaveBeenCalledWith(
        dummyVector,
        {
          type: DocType.MARCO_TEORICO,
          projectName: undefined,
          topK: 3,
          minSimilarity: undefined,
        },
      );
      expect(result.count).toBe(1);
      expect(result.results[0].similarity).toBe(0.89);
    });
  });

  describe('getStats', () => {
    it('should return document and embedding counts grouped by DocType', async () => {
      const stats = await ragService.getStats();

      expect(stats.totalDocuments).toBe(8);
      expect(stats.totalEmbeddings).toBe(45);
      expect(stats.byType.MARCO_TEORICO.documents).toBe(7);
      expect(stats.byType.LEL.embeddings).toBe(17);
    });
  });

  describe('chat', () => {
    it('should retrieve balanced Marco Teórico and LEL sources in ALL scope and map cited flags', async () => {
      (mockVectorStore.similaritySearch as jest.Mock)
        .mockResolvedValueOnce([
          {
            id: 'emb-marco-1',
            documentId: 'doc-marco',
            documentTitle: 'Reglas de Escenarios',
            docType: DocType.MARCO_TEORICO,
            content: 'Los episodios deben redactarse en presente indicativo.',
            metadata: { sectionHeading: 'Episodios' },
            similarity: 0.91,
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'emb-lel-1',
            documentId: 'doc-lel',
            documentTitle: 'LEL - Radiomano',
            docType: DocType.LEL,
            content: 'Símbolo LEL: PRODUCTOR (Sujeto). Organiza la agenda.',
            metadata: { symbolName: 'PRODUCTOR', category: 'Sujeto' },
            similarity: 0.85,
          },
        ]);

      mockLLMProvider.generateStructured.mockResolvedValueOnce({
        answer:
          'Los episodios van en presente [Fuente 1] y el actor corresponde al LEL [Fuente 2].',
        citedSourceNumbers: [1],
        hasSufficientEvidence: true,
      });

      const result = await ragService.chat(
        {
          question: '¿Cómo redactar episodios usando el LEL?',
          projectName: 'Radiomano',
          scope: 'ALL',
          topK: 6,
        },
        { apiKey: 'test-key' },
      );

      expect(mockEmbeddingService.embedText).toHaveBeenCalledWith(
        '¿Cómo redactar episodios usando el LEL?',
        'test-key',
      );
      expect(mockVectorStore.similaritySearch).toHaveBeenNthCalledWith(
        1,
        dummyVector,
        { type: DocType.MARCO_TEORICO, topK: 3 },
      );
      expect(mockVectorStore.similaritySearch).toHaveBeenNthCalledWith(
        2,
        dummyVector,
        { type: DocType.LEL, projectName: 'Radiomano', topK: 3 },
      );
      expect(result.hasSufficientEvidence).toBe(true);
      expect(result.llmProvider).toBe('gemini');
      expect(result.llmModel).toBe('gemini-3.6-flash');
      expect(result.sources).toHaveLength(2);
      expect(result.sources[0]).toMatchObject({
        sourceNumber: 1,
        embeddingId: 'emb-marco-1',
        scope: 'METODOLOGIA',
        cited: true,
      });
      // Source 2 should also be marked cited because [Fuente 2] appears in answer
      expect(result.sources[1]).toMatchObject({
        sourceNumber: 2,
        embeddingId: 'emb-lel-1',
        scope: 'LEL_DOMINIO',
        cited: true,
      });
    });

    it('should include attached markdown context in embedding search query and LLM prompt', async () => {
      await ragService.chat({
        question: '¿Qué símbolos del LEL aparecen en este escenario?',
        attachmentName: 'escenario-radio.md',
        attachmentText: '# Escenario: ADMINISTRAR EL PROGRAMA\nActor: Productor',
        scope: 'LEL',
        projectName: 'Radiomano',
      });

      expect(mockEmbeddingService.embedText).toHaveBeenCalledWith(
        expect.stringContaining('ADMINISTRAR EL PROGRAMA'),
        undefined,
      );
      expect(mockLLMProvider.generateStructured).toHaveBeenCalledWith(
        expect.objectContaining({
          temperature: 0.1,
          userPrompt: expect.stringContaining('escenario-radio.md'),
        }),
      );
    });

    it('should return insufficient evidence without calling LLM when pgvector returns 0 chunks', async () => {
      (mockVectorStore.similaritySearch as jest.Mock).mockResolvedValue([]);

      const result = await ragService.chat({
        question: '¿Qué dice sobre X?',
        scope: 'LEL',
        projectName: 'Proyecto Inexistente',
      });

      expect(result.hasSufficientEvidence).toBe(false);
      expect(result.sources).toEqual([]);
      expect(result.llmProvider).toBe('rag-guard');
      expect(mockLLMProvider.generateStructured).not.toHaveBeenCalled();
    });

    it('should query BASE_DOCUMENTAL scoped strictly to knowledgeBaseId across non-LEL scopes', async () => {
      await ragService.chat({
        question: '¿Qué propone el paper de 2026?',
        scope: 'BASE_DOCUMENTAL',
        knowledgeBaseId: 'kb-papers-2026',
      });

      expect(mockVectorStore.similaritySearch).toHaveBeenCalledWith(
        dummyVector,
        expect.objectContaining({
          knowledgeBaseId: 'kb-papers-2026',
          scopes: expect.arrayContaining([
            'METODOLOGIA',
            'DOCUMENTACION_GENERAL',
            'ESCENARIOS_REF',
          ]),
        }),
      );
    });
  });

  describe('uploadDocuments', () => {
    it('should extract, chunk, and store uploaded .md/.txt files inside the selected KnowledgeBase', async () => {
      const response = await ragService.uploadDocuments(
        [
          {
            originalname: 'paper-requisitos.md',
            buffer: Buffer.from(
              '# Paper 2026\n\n## Introducción\nEvaluación experimental de RAG sobre escenarios.',
              'utf-8',
            ),
          },
          {
            originalname: 'notas.txt',
            buffer: Buffer.from(
              'Notas breves de la investigadora sobre criterios de evaluación.',
              'utf-8',
            ),
          },
        ],
        {
          scope: 'DOCUMENTACION_GENERAL',
          knowledgeBaseId: 'kb-papers-2026',
        },
      );

      expect(response.status).toBe('ok');
      expect(response.uploadedCount).toBe(2);
      expect(response.totalChunksStored).toBeGreaterThanOrEqual(2);
      expect(mockVectorStore.storeDocumentWithEmbeddings).toHaveBeenCalledWith(
        expect.objectContaining({
          knowledgeBaseId: 'kb-papers-2026',
          projectName: null,
          type: 'DOCUMENTACION_GENERAL',
        }),
      );
    });

    it('should store uploaded LEL files with projectName and null knowledgeBaseId (Option 2 separation)', async () => {
      const response = await ragService.uploadDocuments(
        [
          {
            originalname: 'lel-radio.txt',
            buffer: Buffer.from(
              '### Símbolo Nº 1: Productor\n- **Tipo**: Sujeto\n- **Noción**: Organiza el programa.\n- **Impacto**: Coordina el aire.',
              'utf-8',
            ),
          },
        ],
        {
          scope: 'LEL_DOMINIO',
          projectName: 'Radiomano',
        },
      );

      expect(response.uploadedCount).toBe(1);
      expect(response.items[0].projectName).toBe('Radiomano');
      expect(response.items[0].knowledgeBaseId).toBeNull();
      expect(mockVectorStore.storeDocumentWithEmbeddings).toHaveBeenCalledWith(
        expect.objectContaining({
          knowledgeBaseId: null,
          projectName: 'Radiomano',
          sourceFormat: 'txt',
        }),
      );
    });
  });
});

