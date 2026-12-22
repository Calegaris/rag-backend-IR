import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentScope } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import { LLMFactory } from '../llm/llm.factory';
import { callStructuredWithMeta } from '../llm/llm.interface';
import { GeminiEmbeddingService } from '../llm/providers/gemini-embedding.service';
import { IngestCorpusDto } from './dto/ingest-corpus.dto';
import { IngestLelDto } from './dto/ingest-lel.dto';
import { RagChatDto } from './dto/rag-chat.dto';
import { DocType, RagSearchDto } from './dto/rag-search.dto';
import {
  IngestTextDocumentDto,
  UploadDocumentBodyDto,
  UploadDocumentScope,
} from './dto/upload-document.dto';
import { ChunkingService } from './services/chunking.service';
import {
  DocumentExtractorService,
  UploadedFilePayload,
} from './services/document-extractor.service';
import {
  DocumentDetail,
  DocumentSummary,
  KnowledgeBaseSummary,
  RagStatsResponse,
  SimilaritySearchResult,
  VectorStoreService,
} from './services/vector-store.service';

export interface IngestCorpusResponse {
  status: 'ok';
  projectName: string;
  knowledgeBaseId?: string;
  knowledgeBaseName?: string;
  marcoTeoricoFilesProcessed: number;
  marcoTeoricoChunksCount: number;
  lelSymbolsCount: number;
  totalEmbeddingsStored: number;
}

export interface IngestLelResponse {
  status: 'ok';
  projectName: string;
  documentId: string;
  title: string;
  lelSymbolsCount: number;
  embeddingsStored: number;
}

export interface UploadedDocumentItemResult {
  filename: string;
  title: string;
  scope: UploadDocumentScope;
  sourceFormat: string;
  documentId: string;
  chunksStored: number;
  knowledgeBaseId: string | null;
  projectName: string | null;
}

export interface UploadDocumentsResponse {
  status: 'ok';
  uploadedCount: number;
  totalChunksStored: number;
  items: UploadedDocumentItemResult[];
}

export interface RagSearchResponse {
  query: string;
  count: number;
  results: SimilaritySearchResult[];
}

export interface RagChatSource {
  sourceNumber: number;
  embeddingId: string;
  documentId: string;
  documentTitle: string;
  scope: string;
  sourceFormat?: string;
  content: string;
  metadata: Record<string, any>;
  similarity: number;
  cited: boolean;
}

export interface RagChatResponse {
  question: string;
  answer: string;
  hasSufficientEvidence: boolean;
  sources: RagChatSource[];
  llmProvider: string;
  llmModel: string;
  requestedModel?: string;
  actualModel?: string;
  fallbackAttempts?: number;
  latencyMs?: number;
}

export interface RagChatOptions {
  apiKey?: string;
  providerOverride?: string;
  modelOverride?: string;
}

interface RawRagChatLLMResponse {
  answer?: string;
  citedSourceNumbers?: number[];
  hasSufficientEvidence?: boolean;
}

const NON_LEL_SCOPES: DocumentScope[] = [
  DocumentScope.METODOLOGIA,
  DocumentScope.DOCUMENTACION_GENERAL,
  DocumentScope.ESCENARIOS_REF,
];

@Injectable()
export class RagService {
  private readonly logger = new Logger(RagService.name);

  constructor(
    private readonly chunkingService: ChunkingService,
    private readonly vectorStoreService: VectorStoreService,
    private readonly embeddingService: GeminiEmbeddingService,
    @Optional() private readonly llmFactory?: LLMFactory,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly documentExtractor?: DocumentExtractorService,
  ) {}

  // ============================================
  // KNOWLEDGE BASE (CORPUS) CRUD
  // ============================================

  async listKnowledgeBases(): Promise<KnowledgeBaseSummary[]> {
    return this.vectorStoreService.listKnowledgeBases();
  }

  async createKnowledgeBase(
    name: string,
    description?: string,
  ): Promise<KnowledgeBaseSummary> {
    return this.vectorStoreService.createKnowledgeBase(name, description);
  }

  async updateKnowledgeBase(
    id: string,
    payload: { name?: string; description?: string },
  ): Promise<KnowledgeBaseSummary> {
    return this.vectorStoreService.updateKnowledgeBase(id, payload);
  }

  async deleteKnowledgeBase(
    id: string,
  ): Promise<{ deletedId: string; name: string }> {
    return this.vectorStoreService.deleteKnowledgeBase(id);
  }

  // ============================================
  // DOCUMENT CRUD & MULTI-FORMAT INGESTION
  // ============================================

  async listDocuments(filter?: {
    knowledgeBaseId?: string;
    scope?: string;
    projectName?: string;
  }): Promise<DocumentSummary[]> {
    return this.vectorStoreService.listDocuments(filter);
  }

  async getDocumentWithChunks(id: string): Promise<DocumentDetail> {
    return this.vectorStoreService.getDocumentWithChunks(id);
  }

  async deleteDocument(
    id: string,
  ): Promise<{ deletedId: string; title: string }> {
    return this.vectorStoreService.deleteDocument(id);
  }

  async uploadDocuments(
    files: UploadedFilePayload[],
    dto: UploadDocumentBodyDto,
    apiKey?: string,
  ): Promise<UploadDocumentsResponse> {
    if (!files || files.length === 0) {
      throw new BadRequestException(
        'Seleccioná al menos un archivo (.md, .txt, .pdf o .docx) para ingerir.',
      );
    }

    const extractor = this.documentExtractor || new DocumentExtractorService();
    const scope = dto.scope;
    const isLel = scope === 'LEL_DOMINIO';
    const cleanProjectName = dto.projectName?.trim() || '';

    if (isLel && !cleanProjectName) {
      throw new BadRequestException(
        'Indicá el nombre del Proyecto LEL al que pertenece el glosario.',
      );
    }

    const targetKb = isLel
      ? null
      : await this.vectorStoreService.resolveKnowledgeBase(dto.knowledgeBaseId);

    const items: UploadedDocumentItemResult[] = [];
    let totalChunksStored = 0;

    for (const file of files) {
      const extracted = await extractor.extractFromBuffer(
        file.originalname,
        file.buffer,
      );
      const docTitle =
        files.length === 1 && dto.title?.trim()
          ? dto.title.trim()
          : isLel
            ? `LEL - ${cleanProjectName}`
            : extracted.defaultTitle;

      const storedItem = await this.ingestExtractedContent({
        filename: file.originalname,
        title: docTitle,
        text: extracted.text,
        sourceFormat: extracted.sourceFormat,
        scope,
        targetKb,
        projectName: cleanProjectName || null,
        apiKey,
      });

      items.push(storedItem);
      totalChunksStored += storedItem.chunksStored;
    }

    return {
      status: 'ok',
      uploadedCount: items.length,
      totalChunksStored,
      items,
    };
  }

  async ingestTextDocument(
    dto: IngestTextDocumentDto,
    apiKey?: string,
  ): Promise<UploadedDocumentItemResult> {
    const scope = dto.scope;
    const isLel = scope === 'LEL_DOMINIO';
    const cleanProjectName = dto.projectName?.trim() || '';

    if (isLel && !cleanProjectName) {
      throw new BadRequestException(
        'Indicá el nombre del Proyecto LEL al que pertenece el glosario.',
      );
    }

    const targetKb = isLel
      ? null
      : await this.vectorStoreService.resolveKnowledgeBase(dto.knowledgeBaseId);

    const sourceFormat = dto.sourceFormat || 'md';
    const safeFilename = `${dto.title.trim().replace(/[^\w\-áéíóúÁÉÍÓÚñÑ\s]/g, '').trim() || 'documento'}.${sourceFormat}`;

    return this.ingestExtractedContent({
      filename: safeFilename,
      title: isLel && !dto.title.trim() ? `LEL - ${cleanProjectName}` : dto.title.trim(),
      text: dto.content,
      sourceFormat,
      scope,
      targetKb,
      projectName: cleanProjectName || null,
      apiKey,
    });
  }

  private async ingestExtractedContent(params: {
    filename: string;
    title: string;
    text: string;
    sourceFormat: string;
    scope: UploadDocumentScope;
    targetKb: { id: string; name: string } | null;
    projectName: string | null;
    apiKey?: string;
  }): Promise<UploadedDocumentItemResult> {
    const isLel = params.scope === 'LEL_DOMINIO';

    if (isLel) {
      const projectName = params.projectName as string;
      const chunks = this.chunkingService.chunkLelMarkdown(
        projectName,
        params.text,
      );

      if (chunks.length === 0) {
        throw new BadRequestException(
          `No se pudieron extraer símbolos LEL de "${params.filename}". Verificá que contenga bloques con Nombre, Tipo, Noción e Impacto.`,
        );
      }

      const vectors = await this.embeddingService.embedBatch(
        chunks.map((c) => c.content),
        params.apiKey,
      );

      const stored = await this.vectorStoreService.storeDocumentWithEmbeddings({
        title: params.title,
        type: DocumentScope.LEL_DOMINIO,
        content: params.text,
        sourceFormat: params.sourceFormat,
        knowledgeBaseId: null,
        projectName,
        chunks: chunks.map((chunk, idx) => ({
          content: chunk.content,
          vector: vectors[idx],
          metadata: {
            ...chunk.metadata,
            sourceFormat: params.sourceFormat,
            filename: params.filename,
          },
        })),
      });

      this.logger.log(
        `Ingested LEL '${params.title}' (${params.sourceFormat}) for project '${projectName}' (${stored.chunksStored} symbols)`,
      );

      return {
        filename: params.filename,
        title: params.title,
        scope: params.scope,
        sourceFormat: params.sourceFormat,
        documentId: stored.documentId,
        chunksStored: stored.chunksStored,
        knowledgeBaseId: null,
        projectName,
      };
    }

    const chunks = this.chunkingService.chunkGeneralDocument(
      params.filename,
      params.text,
      {
        title: params.title,
        scope: params.scope,
        sourceFormat: params.sourceFormat,
        knowledgeBaseName: params.targetKb?.name,
      },
    );

    if (chunks.length === 0) {
      throw new BadRequestException(
        `No se generaron fragmentos indexables a partir de "${params.filename}".`,
      );
    }

    const vectors = await this.embeddingService.embedBatch(
      chunks.map((c) => c.content),
      params.apiKey,
    );

    const stored = await this.vectorStoreService.storeDocumentWithEmbeddings({
      title: params.title,
      type: params.scope,
      content: params.text,
      sourceFormat: params.sourceFormat,
      knowledgeBaseId: params.targetKb?.id ?? null,
      projectName: null,
      chunks: chunks.map((chunk, idx) => ({
        content: chunk.content,
        vector: vectors[idx],
        metadata: chunk.metadata,
      })),
    });

    this.logger.log(
      `Ingested '${params.title}' (${params.scope}, ${params.sourceFormat}) into KB '${params.targetKb?.name || 'default'}' (${stored.chunksStored} chunks)`,
    );

    return {
      filename: params.filename,
      title: params.title,
      scope: params.scope,
      sourceFormat: params.sourceFormat,
      documentId: stored.documentId,
      chunksStored: stored.chunksStored,
      knowledgeBaseId: params.targetKb?.id ?? null,
      projectName: null,
    };
  }

  // ============================================
  // LEGACY / DEFAULT CORPUS & LEL INGESTION
  // ============================================

  async ingestCorpus(
    dto?: IngestCorpusDto,
    apiKey?: string,
  ): Promise<IngestCorpusResponse> {
    const projectName =
      dto?.projectName?.trim() || 'Gestión de Documentos en Juzgado';

    const resolveKbFn = (this.vectorStoreService as any)?.resolveKnowledgeBase;
    const targetKb =
      typeof resolveKbFn === 'function'
        ? await this.vectorStoreService.resolveKnowledgeBase(dto?.knowledgeBaseId)
        : null;

    const corpusBaseDir = this.resolveCorpusBaseDir();
    const marcoTeoricoDir = path.join(
      corpusBaseDir,
      'marco-teorico-particionado',
    );
    const lelFilePath = path.join(
      corpusBaseDir,
      'casos-estudio',
      'Caso Gestion Documentos Juzgado',
      'texto-anonimizado',
      '02-lel-normalizado.md',
    );

    if (!fs.existsSync(marcoTeoricoDir)) {
      throw new NotFoundException(
        `Marco Teórico directory not found at: ${marcoTeoricoDir}`,
      );
    }

    if (!fs.existsSync(lelFilePath)) {
      throw new NotFoundException(
        `Normalized LEL file not found at: ${lelFilePath}`,
      );
    }

    const files = fs
      .readdirSync(marcoTeoricoDir)
      .filter(
        (file) =>
          file.toLowerCase().endsWith('.md') &&
          file.toUpperCase() !== 'MANIFEST.MD',
      )
      .sort();

    let marcoTeoricoFilesProcessed = 0;
    let marcoTeoricoChunksCount = 0;

    for (const filename of files) {
      const fullPath = path.join(marcoTeoricoDir, filename);
      const rawMarkdown = fs.readFileSync(fullPath, 'utf-8');
      const chunks = this.chunkingService.chunkMarcoTeoricoFile(
        filename,
        rawMarkdown,
      );

      if (chunks.length === 0) {
        continue;
      }

      const vectors = await this.embeddingService.embedBatch(
        chunks.map((c) => c.content),
        apiKey,
      );

      const docTitle = chunks[0].metadata.title || filename;

      const stored = await this.vectorStoreService.storeDocumentWithEmbeddings({
        title: docTitle,
        type: DocType.MARCO_TEORICO,
        content: rawMarkdown,
        filePath: fullPath,
        sourceFormat: 'md',
        knowledgeBaseId: targetKb?.id ?? null,
        chunks: chunks.map((chunk, idx) => ({
          content: chunk.content,
          vector: vectors[idx],
          metadata: chunk.metadata,
        })),
      });

      marcoTeoricoFilesProcessed++;
      marcoTeoricoChunksCount += stored.chunksStored;
      this.logger.log(
        `Ingested Marco Teórico file '${filename}' (${stored.chunksStored} chunks)`,
      );
    }

    const rawLelMarkdown = fs.readFileSync(lelFilePath, 'utf-8');
    const lelResult = await this.ingestLel(
      {
        projectName,
        title: `LEL - ${projectName}`,
        lelMarkdown: rawLelMarkdown,
      },
      apiKey,
      lelFilePath,
    );

    const lelSymbolsCount = lelResult.lelSymbolsCount;
    const totalEmbeddingsStored = marcoTeoricoChunksCount + lelSymbolsCount;

    return {
      status: 'ok',
      projectName,
      knowledgeBaseId: targetKb?.id,
      knowledgeBaseName: targetKb?.name,
      marcoTeoricoFilesProcessed,
      marcoTeoricoChunksCount,
      lelSymbolsCount,
      totalEmbeddingsStored,
    };
  }

  async ingestLel(
    dto: IngestLelDto,
    apiKey?: string,
    filePath?: string,
  ): Promise<IngestLelResponse> {
    const chunks = this.chunkingService.chunkLelMarkdown(
      dto.projectName,
      dto.lelMarkdown,
    );

    if (chunks.length === 0) {
      throw new BadRequestException(
        'No LEL symbols could be extracted from the provided markdown.',
      );
    }

    const vectors = await this.embeddingService.embedBatch(
      chunks.map((c) => c.content),
      apiKey,
    );

    const title = dto.title?.trim() || `LEL - ${dto.projectName}`;

    const stored = await this.vectorStoreService.storeDocumentWithEmbeddings({
      title,
      type: DocType.LEL,
      content: dto.lelMarkdown,
      filePath,
      sourceFormat: 'md',
      knowledgeBaseId: null,
      projectName: dto.projectName.trim(),
      chunks: chunks.map((chunk, idx) => ({
        content: chunk.content,
        vector: vectors[idx],
        metadata: chunk.metadata,
      })),
    });

    this.logger.log(
      `Ingested LEL '${title}' for project '${dto.projectName}' (${stored.chunksStored} symbols)`,
    );

    return {
      status: 'ok',
      projectName: dto.projectName,
      documentId: stored.documentId,
      title,
      lelSymbolsCount: chunks.length,
      embeddingsStored: stored.chunksStored,
    };
  }

  // ============================================
  // SEARCH, STATS & GROUNDED RAG CHAT
  // ============================================

  async search(
    dto: RagSearchDto,
    apiKey?: string,
  ): Promise<RagSearchResponse> {
    const queryVector = await this.embeddingService.embedText(
      dto.query,
      apiKey,
    );

    const isLelQuery =
      dto.type === DocType.LEL || dto.type === 'LEL_DOMINIO';

    const searchOptions: any = {
      type: dto.type,
      projectName: dto.projectName,
      topK: dto.topK ?? 5,
      minSimilarity: dto.minSimilarity,
    };

    if (!isLelQuery && dto.knowledgeBaseId?.trim()) {
      searchOptions.knowledgeBaseId = dto.knowledgeBaseId.trim();
    }

    const results = await this.vectorStoreService.similaritySearch(
      queryVector,
      searchOptions,
    );

    return {
      query: dto.query,
      count: results.length,
      results,
    };
  }

  async getStats(knowledgeBaseId?: string): Promise<RagStatsResponse> {
    return this.vectorStoreService.getStats(knowledgeBaseId);
  }

  async chat(
    dto: RagChatDto,
    options?: RagChatOptions,
  ): Promise<RagChatResponse> {
    const scope = dto.scope || 'ALL';
    const topK = dto.topK ?? 8;
    const projectName = dto.projectName?.trim() || undefined;
    const knowledgeBaseId = dto.knowledgeBaseId?.trim() || undefined;

    const retrievedChunks = await this.retrieveChatChunks(
      dto.question,
      dto.attachmentText,
      scope,
      knowledgeBaseId,
      projectName,
      topK,
      options?.apiKey,
    );

    if (retrievedChunks.length === 0) {
      const scopeHint =
        scope === 'LEL'
          ? `el LEL del proyecto "${projectName || 'sin proyecto seleccionado'}"`
          : scope === 'MARCO_TEORICO' || scope === 'BASE_DOCUMENTAL'
            ? 'la Base Documental seleccionada'
            : 'la Base Documental y el LEL del proyecto seleccionado';

      return {
        question: dto.question,
        answer: `No se recuperaron fragmentos relevantes en pgvector para ${scopeHint}. Verificá que la base documental o el LEL del proyecto tengan archivos indexados antes de consultar.`,
        hasSufficientEvidence: false,
        sources: [],
        llmProvider: 'rag-guard',
        llmModel: 'no-sources-retrieved',
      };
    }

    if (!this.llmFactory) {
      throw new Error('LLMFactory no está disponible en RagService.');
    }

    const provider = this.llmFactory.getProvider(options?.providerOverride);
    const llmModel =
      options?.modelOverride ||
      this.configService?.get<string>('llm.model') ||
      'gemini-3.6-flash';

    const systemPrompt = this.buildChatSystemPrompt();
    const userPrompt = this.buildChatUserPrompt(
      dto,
      retrievedChunks,
      scope,
      projectName,
    );

    this.logger.log(
      `Executing grounded RAG chat (${scope}, kb=${knowledgeBaseId || 'default'}, sources=${retrievedChunks.length}) using ${provider.providerName} (${llmModel})`,
    );

    const llmResult = await callStructuredWithMeta<RawRagChatLLMResponse>(
      provider,
      {
        systemPrompt,
        userPrompt,
        apiKeyOverride: options?.apiKey,
        modelOverride: llmModel,
        temperature: 0.1,
      },
      llmModel,
    );

    const rawOutput = llmResult.data;
    const llmMeta = llmResult.meta;

    const answer =
      typeof rawOutput?.answer === 'string' && rawOutput.answer.trim()
        ? rawOutput.answer.trim()
        : 'No se pudo generar una respuesta fundamentada a partir de las fuentes recuperadas.';

    const citedSet = this.resolveCitedSourceNumbers(
      rawOutput?.citedSourceNumbers,
      answer,
      retrievedChunks.length,
    );

    const hasSufficientEvidence =
      typeof rawOutput?.hasSufficientEvidence === 'boolean'
        ? rawOutput.hasSufficientEvidence
        : citedSet.size > 0;

    const sources: RagChatSource[] = retrievedChunks.map((chunk, idx) => {
      const sourceNumber = idx + 1;
      return {
        sourceNumber,
        embeddingId: chunk.id,
        documentId: chunk.documentId,
        documentTitle: chunk.documentTitle,
        scope:
          chunk.scope ||
          (chunk.docType === DocType.LEL ? 'LEL_DOMINIO' : 'METODOLOGIA'),
        sourceFormat: chunk.sourceFormat,
        content: chunk.content,
        metadata: chunk.metadata ?? {},
        similarity: chunk.similarity,
        cited: citedSet.has(sourceNumber),
      };
    });

    return {
      question: dto.question,
      answer,
      hasSufficientEvidence,
      sources,
      llmProvider: llmMeta.providerName,
      llmModel: llmMeta.actualModel,
      requestedModel: llmMeta.requestedModel,
      actualModel: llmMeta.actualModel,
      fallbackAttempts: llmMeta.fallbackAttempts,
      latencyMs: llmMeta.latencyMs,
    };
  }

  private async retrieveChatChunks(
    question: string,
    attachmentText: string | undefined,
    scope: 'ALL' | 'BASE_DOCUMENTAL' | 'MARCO_TEORICO' | 'LEL',
    knowledgeBaseId: string | undefined,
    projectName: string | undefined,
    topK: number,
    apiKey?: string,
  ): Promise<SimilaritySearchResult[]> {
    const trimmedAttachment = attachmentText?.trim();
    const searchQuery = trimmedAttachment
      ? `${question.trim()}\n\nContexto adjunto:\n${trimmedAttachment.slice(0, 800)}`
      : question.trim();

    const queryVector = await this.embeddingService.embedText(
      searchQuery,
      apiKey,
    );

    if (scope === 'MARCO_TEORICO' || scope === 'BASE_DOCUMENTAL') {
      return this.vectorStoreService.similaritySearch(queryVector, {
        ...(knowledgeBaseId
          ? { scopes: NON_LEL_SCOPES, knowledgeBaseId }
          : { type: DocType.MARCO_TEORICO }),
        topK,
      });
    }

    if (scope === 'LEL') {
      return this.vectorStoreService.similaritySearch(queryVector, {
        type: DocType.LEL,
        projectName,
        topK,
      });
    }

    const perCorpusTopK = Math.max(1, Math.ceil(topK / 2));
    const [baseChunks, lelChunks] = await Promise.all([
      this.vectorStoreService.similaritySearch(queryVector, {
        ...(knowledgeBaseId
          ? { scopes: NON_LEL_SCOPES, knowledgeBaseId }
          : { type: DocType.MARCO_TEORICO }),
        topK: perCorpusTopK,
      }),
      this.vectorStoreService.similaritySearch(queryVector, {
        type: DocType.LEL,
        projectName,
        topK: perCorpusTopK,
      }),
    ]);

    const deduplicated = new Map<string, SimilaritySearchResult>();
    for (const chunk of [...baseChunks, ...lelChunks]) {
      if (!deduplicated.has(chunk.id)) {
        deduplicated.set(chunk.id, chunk);
      }
    }

    return Array.from(deduplicated.values())
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, topK);
  }

  private buildChatSystemPrompt(): string {
    return `Eres un Consultor Experto en Ingeniería de Requisitos (Técnica de Escenarios y Léxico Extendido del Lenguaje - LEL según Hadad y Calegari) operando en modo RAG DE GROUNDING ESTRICTO ("Fuentes Primero").

REGLAS OBLIGATORIAS DE COMPORTAMIENTO:
1. EXCLUSIVIDAD DE FUENTES: Responde ÚNICAMENTE utilizando la evidencia textual provista en "FUENTES RECUPERADAS DE LA BASE VECTORIAL" ([Fuente 1]..[Fuente N]) y, cuando corresponda, analizando el "DOCUMENTO O ESCENARIO ADJUNTO POR EL USUARIO" contrastándolo contra dichas fuentes.
2. PROHIBIDO USAR CONOCIMIENTO PREVIO NO RESPALDADO: No completes información faltante con conocimiento general de tu entrenamiento ni inventes reglas o símbolos del dominio.
3. MANEJO DE EVIDENCIA INSUFICIENTE: Si las fuentes recuperadas no alcanzan para responder total o parcialmente la pregunta, dilo de manera explícita (indicando exactamente qué no aparece en las fuentes indexadas) y establece "hasSufficientEvidence": false.
4. CITACIÓN OBLIGATORIA: Toda afirmación sustentada en los fragmentos recuperados debe incluir la referencia exacta en línea usando el formato [Fuente X] (por ejemplo: "Los escenarios futuros incluyen al Sistema como actor [Fuente 2].").

DEBES RESPONDER EXCLUSIVAMENTE UN OBJETO JSON con este esquema exacto:
{
  "answer": "Respuesta clara en Markdown (español) fundamentada en las fuentes, con citas [Fuente X] en cada afirmación.",
  "citedSourceNumbers": [1, 2],
  "hasSufficientEvidence": true
}`;
  }

  private buildChatUserPrompt(
    dto: RagChatDto,
    chunks: SimilaritySearchResult[],
    scope: 'ALL' | 'BASE_DOCUMENTAL' | 'MARCO_TEORICO' | 'LEL',
    projectName?: string,
  ): string {
    const sourcesSection = chunks
      .map((chunk, idx) => {
        const sourceNum = idx + 1;
        const label =
          chunk.scope ||
          (chunk.docType === DocType.LEL ? 'LEL_DOMINIO' : 'METODOLOGIA');
        const simPct = (chunk.similarity * 100).toFixed(1);
        return `[Fuente ${sourceNum}] (${label} | Documento: ${chunk.documentTitle} | Similitud: ${simPct}%)\n${chunk.content}`;
      })
      .join('\n\n---\n\n');

    const recentHistory = (dto.history ?? []).slice(-6);
    const historySection =
      recentHistory.length > 0
        ? `HISTORIAL RECIENTE DE CONVERSACIÓN:\n${recentHistory
            .map(
              (m) =>
                `${m.role === 'user' ? 'Usuario' : 'Asistente'}: ${m.content.slice(0, 1200)}`,
            )
            .join('\n')}\n\n`
        : '';

    const trimmedAttachment = dto.attachmentText?.trim();
    const attachmentSection = trimmedAttachment
      ? `DOCUMENTO O ESCENARIO ADJUNTO POR EL USUARIO (${dto.attachmentName || 'Texto pegado'}):\n"""\n${trimmedAttachment.slice(0, 24000)}\n"""\n\n`
      : '';

    return `ALCANCE DE BÚSQUEDA: ${scope}${projectName ? ` | PROYECTO ACTIVO: ${projectName}` : ''}

FUENTES RECUPERADAS DE LA BASE VECTORIAL (pgvector):
${sourcesSection}

${attachmentSection}${historySection}PREGUNTA ACTUAL DEL USUARIO:
${dto.question.trim()}`;
  }

  private resolveCitedSourceNumbers(
    reported: unknown,
    answer: string,
    maxSources: number,
  ): Set<number> {
    const cited = new Set<number>();

    if (Array.isArray(reported)) {
      for (const item of reported) {
        const num = Number(item);
        if (Number.isInteger(num) && num >= 1 && num <= maxSources) {
          cited.add(num);
        }
      }
    }

    const citationRegex = /\[Fuente\s*(\d+)\]/gi;
    let match: RegExpExecArray | null = null;
    while ((match = citationRegex.exec(answer)) !== null) {
      const num = Number(match[1]);
      if (Number.isInteger(num) && num >= 1 && num <= maxSources) {
        cited.add(num);
      }
    }

    return cited;
  }

  private resolveCorpusBaseDir(): string {
    const candidates = [
      path.resolve(process.cwd(), '..', 'luis-angel-calegari'),
      path.resolve(process.cwd(), 'luis-angel-calegari'),
      path.resolve(__dirname, '../../../../luis-angel-calegari'),
      path.resolve(__dirname, '../../../../../luis-angel-calegari'),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    return candidates[0];
  }
}
