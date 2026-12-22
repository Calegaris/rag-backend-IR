import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DocumentScope, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { DocType } from '../dto/rag-search.dto';

export { DocType };

export const DEFAULT_KNOWLEDGE_BASE_ID = 'kb-default-hadad-calegari';
export const DEFAULT_KNOWLEDGE_BASE_NAME = 'Corpus Base (Hadad / Calegari)';

export interface VectorChunkInput {
  content: string;
  vector: number[];
  metadata?: Record<string, any>;
}

export interface StoreDocumentParams {
  title: string;
  type: DocType | DocumentScope | string;
  content: string;
  filePath?: string;
  sourceFormat?: string;
  knowledgeBaseId?: string | null;
  projectName?: string | null;
  chunks: VectorChunkInput[];
}

export interface SimilaritySearchOptions {
  type?: DocType | DocumentScope | string;
  scopes?: DocumentScope[];
  knowledgeBaseId?: string;
  projectName?: string;
  topK?: number;
  minSimilarity?: number;
}

export interface SimilaritySearchResult {
  id: string;
  documentId: string;
  documentTitle: string;
  docType: DocType;
  scope: string;
  sourceFormat?: string;
  knowledgeBaseId?: string | null;
  projectName?: string | null;
  content: string;
  metadata: Record<string, any> | null;
  similarity: number;
}

export interface KnowledgeBaseSummary {
  id: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  documentsCount: number;
  embeddingsCount: number;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface DocumentSummary {
  id: string;
  title: string;
  scope: string;
  sourceFormat: string;
  projectName: string | null;
  knowledgeBaseId: string | null;
  knowledgeBaseName: string | null;
  chunksCount: number;
  uploadedAt: Date | string;
  updatedAt: Date | string;
}

export interface DocumentChunkItem {
  id: string;
  content: string;
  metadata: Record<string, any> | null;
  createdAt: Date | string;
}

export interface DocumentDetail extends DocumentSummary {
  contentPreview: string;
  totalChars: number;
  chunks: DocumentChunkItem[];
}

export interface IndexedLelProjectStat {
  projectName: string;
  documentId: string;
  title: string;
  sourceFormat?: string;
  symbolsCount: number;
  uploadedAt: Date | string;
}

export interface RagStatsResponse {
  totalDocuments: number;
  totalEmbeddings: number;
  activeKnowledgeBaseId?: string;
  byType: {
    MARCO_TEORICO: {
      documents: number;
      embeddings: number;
    };
    DOCUMENTACION_GENERAL?: {
      documents: number;
      embeddings: number;
    };
    ESCENARIOS_REF?: {
      documents: number;
      embeddings: number;
    };
    LEL: {
      documents: number;
      embeddings: number;
    };
  };
  knowledgeBases?: KnowledgeBaseSummary[];
  projects?: IndexedLelProjectStat[];
}

@Injectable()
export class VectorStoreService {
  constructor(private readonly prisma: PrismaService) {}

  toDocumentScope(type: DocType | DocumentScope | string): DocumentScope {
    const normalized = String(type).toUpperCase().trim();
    if (
      normalized === DocType.MARCO_TEORICO ||
      normalized === DocumentScope.METODOLOGIA
    ) {
      return DocumentScope.METODOLOGIA;
    }
    if (
      normalized === DocType.LEL ||
      normalized === DocumentScope.LEL_DOMINIO
    ) {
      return DocumentScope.LEL_DOMINIO;
    }
    if (normalized === DocumentScope.ESCENARIOS_REF) {
      return DocumentScope.ESCENARIOS_REF;
    }
    if (normalized === 'DOCUMENTACION_GENERAL') {
      return DocumentScope.DOCUMENTACION_GENERAL;
    }
    return DocumentScope.METODOLOGIA;
  }

  toDocType(scope: DocumentScope | string): DocType {
    const normalized = String(scope).toUpperCase().trim();
    if (
      normalized === DocumentScope.LEL_DOMINIO ||
      normalized === DocType.LEL
    ) {
      return DocType.LEL;
    }
    return DocType.MARCO_TEORICO;
  }

  async ensureDefaultKnowledgeBase(): Promise<KnowledgeBaseSummary> {
    const kbModel = (this.prisma as any).knowledgeBase;
    if (!kbModel) {
      return {
        id: DEFAULT_KNOWLEDGE_BASE_ID,
        name: DEFAULT_KNOWLEDGE_BASE_NAME,
        description:
          'Base metodológica inicial con las reglas oficiales de Escenarios y Checklist v3.',
        isDefault: true,
        documentsCount: 0,
        embeddingsCount: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    }

    const existing =
      (await kbModel.findFirst({
        where: { isDefault: true },
      })) ||
      (await kbModel.findUnique({
        where: { id: DEFAULT_KNOWLEDGE_BASE_ID },
      }));

    const kb =
      existing ||
      (await kbModel.create({
        data: {
          id: DEFAULT_KNOWLEDGE_BASE_ID,
          name: DEFAULT_KNOWLEDGE_BASE_NAME,
          description:
            'Base metodológica inicial con las reglas oficiales de Escenarios y Checklist v3.',
          isDefault: true,
        },
      }));

    return {
      id: kb.id,
      name: kb.name,
      description: kb.description ?? null,
      isDefault: Boolean(kb.isDefault),
      documentsCount: 0,
      embeddingsCount: 0,
      createdAt: kb.createdAt,
      updatedAt: kb.updatedAt,
    };
  }

  async resolveKnowledgeBase(knowledgeBaseId?: string) {
    const kbModel = (this.prisma as any).knowledgeBase;
    if (!kbModel) {
      return this.ensureDefaultKnowledgeBase();
    }

    if (knowledgeBaseId?.trim()) {
      const found = await kbModel.findUnique({
        where: { id: knowledgeBaseId.trim() },
      });
      if (!found) {
        throw new NotFoundException(
          `No se encontró la base documental con ID "${knowledgeBaseId}".`,
        );
      }
      return found;
    }

    return this.ensureDefaultKnowledgeBase();
  }

  async listKnowledgeBases(): Promise<KnowledgeBaseSummary[]> {
    const kbModel = (this.prisma as any).knowledgeBase;
    if (!kbModel) {
      return [];
    }

    await this.ensureDefaultKnowledgeBase();

    const rows = await kbModel.findMany({
      include: {
        documents: {
          select: {
            id: true,
            _count: { select: { embeddings: true } },
          },
        },
      },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });

    return rows.map((kb: any) => {
      const documentsCount = Array.isArray(kb.documents)
        ? kb.documents.length
        : 0;
      const embeddingsCount = Array.isArray(kb.documents)
        ? kb.documents.reduce(
            (sum: number, doc: any) => sum + (doc._count?.embeddings ?? 0),
            0,
          )
        : 0;
      return {
        id: kb.id,
        name: kb.name,
        description: kb.description ?? null,
        isDefault: Boolean(kb.isDefault),
        documentsCount,
        embeddingsCount,
        createdAt: kb.createdAt,
        updatedAt: kb.updatedAt,
      };
    });
  }

  async createKnowledgeBase(
    name: string,
    description?: string,
  ): Promise<KnowledgeBaseSummary> {
    const cleanName = name.trim();
    const existing = await this.prisma.knowledgeBase.findUnique({
      where: { name: cleanName },
    });
    if (existing) {
      throw new ConflictException(
        `Ya existe una base documental llamada "${cleanName}".`,
      );
    }

    const kb = await this.prisma.knowledgeBase.create({
      data: {
        name: cleanName,
        description: description?.trim() || null,
        isDefault: false,
      },
    });

    return {
      id: kb.id,
      name: kb.name,
      description: kb.description ?? null,
      isDefault: kb.isDefault,
      documentsCount: 0,
      embeddingsCount: 0,
      createdAt: kb.createdAt,
      updatedAt: kb.updatedAt,
    };
  }

  async updateKnowledgeBase(
    id: string,
    payload: { name?: string; description?: string },
  ): Promise<KnowledgeBaseSummary> {
    const existing = await this.prisma.knowledgeBase.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(
        `No se encontró la base documental con ID "${id}".`,
      );
    }

    if (payload.name && payload.name.trim() !== existing.name) {
      const duplicate = await this.prisma.knowledgeBase.findUnique({
        where: { name: payload.name.trim() },
      });
      if (duplicate) {
        throw new ConflictException(
          `Ya existe otra base documental llamada "${payload.name.trim()}".`,
        );
      }
    }

    const updated = await this.prisma.knowledgeBase.update({
      where: { id },
      data: {
        name: payload.name?.trim() ?? existing.name,
        description:
          payload.description !== undefined
            ? payload.description.trim() || null
            : existing.description,
      },
      include: {
        documents: {
          select: {
            id: true,
            _count: { select: { embeddings: true } },
          },
        },
      },
    });

    return {
      id: updated.id,
      name: updated.name,
      description: updated.description ?? null,
      isDefault: updated.isDefault,
      documentsCount: updated.documents.length,
      embeddingsCount: updated.documents.reduce(
        (sum, doc) => sum + (doc._count?.embeddings ?? 0),
        0,
      ),
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
    };
  }

  async deleteKnowledgeBase(
    id: string,
  ): Promise<{ deletedId: string; name: string }> {
    const existing = await this.prisma.knowledgeBase.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(
        `No se encontró la base documental con ID "${id}".`,
      );
    }
    if (existing.isDefault) {
      throw new BadRequestException(
        'No se puede eliminar la Base Documental por defecto. Podés eliminar sus documentos individuales si necesitás reemplazarlos.',
      );
    }

    await this.prisma.knowledgeBase.delete({ where: { id } });
    return { deletedId: id, name: existing.name };
  }

  async storeDocumentWithEmbeddings(
    params: StoreDocumentParams,
  ): Promise<{ documentId: string; chunksStored: number }> {
    const scope = this.toDocumentScope(params.type);
    const isLel = scope === DocumentScope.LEL_DOMINIO;
    const cleanProjectName = isLel
      ? params.projectName?.trim() || null
      : null;

    let resolvedKnowledgeBaseId: string | null = null;
    if (!isLel) {
      const kbModel = (this.prisma as any).knowledgeBase;
      if (params.knowledgeBaseId?.trim()) {
        resolvedKnowledgeBaseId = params.knowledgeBaseId.trim();
      } else if (kbModel) {
        const defaultKb = await this.ensureDefaultKnowledgeBase();
        resolvedKnowledgeBaseId = defaultKb.id;
      }
    }

    // Idempotent replacement:
    // - LEL documents replace by { scope: LEL_DOMINIO, projectName } when projectName is known
    // - Documentary/methodology docs replace by { scope, title, knowledgeBaseId }
    if (isLel && cleanProjectName) {
      await this.prisma.document.deleteMany({
        where: {
          scope: DocumentScope.LEL_DOMINIO,
          OR: [
            { projectName: cleanProjectName },
            { title: params.title },
          ],
        },
      });
    } else if (!isLel && resolvedKnowledgeBaseId) {
      await this.prisma.document.deleteMany({
        where: {
          title: params.title,
          scope,
          knowledgeBaseId: resolvedKnowledgeBaseId,
        },
      });
    } else {
      await this.prisma.document.deleteMany({
        where: {
          title: params.title,
          scope,
        },
      });
    }

    const createData: any = {
      title: params.title,
      scope,
      content: params.content,
      filePath: params.filePath,
      sourceFormat: params.sourceFormat || 'md',
      projectName: cleanProjectName,
      knowledgeBaseId: resolvedKnowledgeBaseId,
    };

    const document = await this.prisma.document.create({
      data: createData,
    });

    for (const chunk of params.chunks) {
      const id = randomUUID();
      const vectorString = `[${chunk.vector.join(',')}]`;
      const metadataJson = JSON.stringify(chunk.metadata ?? {});

      await this.prisma.$executeRaw`
        INSERT INTO "Embedding" ("id", "documentId", "content", "vector", "metadata", "createdAt")
        VALUES (${id}, ${document.id}, ${chunk.content}, ${vectorString}::vector, ${metadataJson}::jsonb, NOW())
      `;
    }

    return {
      documentId: document.id,
      chunksStored: params.chunks.length,
    };
  }

  async listDocuments(filter?: {
    knowledgeBaseId?: string;
    scope?: string;
    projectName?: string;
  }): Promise<DocumentSummary[]> {
    const where: any = {};

    if (filter?.scope) {
      where.scope = this.toDocumentScope(filter.scope);
    }

    if (filter?.knowledgeBaseId?.trim()) {
      where.knowledgeBaseId = filter.knowledgeBaseId.trim();
    }

    if (filter?.projectName?.trim()) {
      where.projectName = filter.projectName.trim();
    }

    const docs = await this.prisma.document.findMany({
      where,
      select: {
        id: true,
        title: true,
        scope: true,
        sourceFormat: true,
        projectName: true,
        knowledgeBaseId: true,
        uploadedAt: true,
        updatedAt: true,
        knowledgeBase: {
          select: { name: true },
        },
        _count: {
          select: { embeddings: true },
        },
      },
      orderBy: { uploadedAt: 'desc' },
    });

    return docs.map((doc: any) => ({
      id: doc.id,
      title: doc.title,
      scope: doc.scope,
      sourceFormat: doc.sourceFormat || 'md',
      projectName: doc.projectName ?? null,
      knowledgeBaseId: doc.knowledgeBaseId ?? null,
      knowledgeBaseName: doc.knowledgeBase?.name ?? null,
      chunksCount: doc._count?.embeddings ?? 0,
      uploadedAt: doc.uploadedAt,
      updatedAt: doc.updatedAt,
    }));
  }

  async getDocumentWithChunks(id: string): Promise<DocumentDetail> {
    const doc: any = await this.prisma.document.findUnique({
      where: { id },
      include: {
        knowledgeBase: { select: { name: true } },
        embeddings: {
          select: {
            id: true,
            content: true,
            metadata: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!doc) {
      throw new NotFoundException(
        `No se encontró el documento con ID "${id}".`,
      );
    }

    const fullContent = String(doc.content || '');
    return {
      id: doc.id,
      title: doc.title,
      scope: doc.scope,
      sourceFormat: doc.sourceFormat || 'md',
      projectName: doc.projectName ?? null,
      knowledgeBaseId: doc.knowledgeBaseId ?? null,
      knowledgeBaseName: doc.knowledgeBase?.name ?? null,
      chunksCount: doc.embeddings?.length ?? 0,
      uploadedAt: doc.uploadedAt,
      updatedAt: doc.updatedAt,
      contentPreview: fullContent.slice(0, 1200),
      totalChars: fullContent.length,
      chunks: (doc.embeddings || []).map((emb: any) => ({
        id: emb.id,
        content: emb.content,
        metadata: emb.metadata ?? null,
        createdAt: emb.createdAt,
      })),
    };
  }

  async deleteDocument(id: string): Promise<{ deletedId: string; title: string }> {
    const doc = await this.prisma.document.findUnique({
      where: { id },
      select: { id: true, title: true },
    });
    if (!doc) {
      throw new NotFoundException(
        `No se encontró el documento con ID "${id}".`,
      );
    }
    await this.prisma.document.delete({ where: { id } });
    return { deletedId: doc.id, title: doc.title };
  }

  async similaritySearch(
    queryVector: number[],
    options?: SimilaritySearchOptions,
  ): Promise<SimilaritySearchResult[]> {
    const vectorString = `[${queryVector.join(',')}]`;
    const topK = options?.topK ?? 5;
    const minSimilarity = options?.minSimilarity;
    const projectName = options?.projectName?.trim();
    const knowledgeBaseId = options?.knowledgeBaseId?.trim();

    const conditions: Prisma.Sql[] = [Prisma.sql`1=1`];

    if (options?.scopes && options.scopes.length > 0) {
      const scopeSqlList = options.scopes.map(
        (s) => Prisma.sql`${s}::"DocumentScope"`,
      );
      conditions.push(
        Prisma.sql`d."scope" IN (${Prisma.join(scopeSqlList, ', ')})`,
      );
    } else if (options?.type) {
      const scope = this.toDocumentScope(options.type);
      conditions.push(Prisma.sql`d."scope" = ${scope}::"DocumentScope"`);
    }

    if (knowledgeBaseId) {
      conditions.push(Prisma.sql`d."knowledgeBaseId" = ${knowledgeBaseId}`);
    }

    if (projectName) {
      conditions.push(
        Prisma.sql`COALESCE(d."projectName", e."metadata"->>'projectName') = ${projectName}`,
      );
    }

    if (minSimilarity !== undefined && minSimilarity !== null) {
      conditions.push(
        Prisma.sql`(1 - (e."vector" <=> ${vectorString}::vector)) >= ${minSimilarity}`,
      );
    }

    const whereClause = Prisma.join(conditions, ' AND ');

    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        documentId: string;
        documentTitle: string;
        scope: string;
        sourceFormat?: string;
        knowledgeBaseId?: string | null;
        projectName?: string | null;
        content: string;
        metadata: Record<string, any> | null;
        similarity: number;
      }>
    >`
      SELECT
        e."id",
        e."documentId",
        d."title" AS "documentTitle",
        d."scope"::text AS "scope",
        d."sourceFormat",
        d."knowledgeBaseId",
        COALESCE(d."projectName", e."metadata"->>'projectName') AS "projectName",
        e."content",
        e."metadata",
        1 - (e."vector" <=> ${vectorString}::vector) AS "similarity"
      FROM "Embedding" e
      INNER JOIN "Document" d ON d."id" = e."documentId"
      WHERE ${whereClause}
      ORDER BY e."vector" <=> ${vectorString}::vector ASC
      LIMIT ${topK}
    `;

    return rows.map((row) => ({
      id: row.id,
      documentId: row.documentId,
      documentTitle: row.documentTitle,
      docType: this.toDocType(row.scope),
      scope: row.scope,
      sourceFormat: row.sourceFormat,
      knowledgeBaseId: row.knowledgeBaseId ?? null,
      projectName: row.projectName ?? null,
      content: row.content,
      metadata: row.metadata,
      similarity: Number(row.similarity),
    }));
  }

  async getStats(knowledgeBaseId?: string): Promise<RagStatsResponse> {
    const cleanKbId = knowledgeBaseId?.trim() || undefined;
    const kbScopeFilter = cleanKbId ? { knowledgeBaseId: cleanKbId } : {};

    const findManyFn = (this.prisma.document as any)?.findMany;
    const lelDocumentsPromise: Promise<any[]> =
      typeof findManyFn === 'function'
        ? this.prisma.document.findMany({
            where: { scope: DocumentScope.LEL_DOMINIO },
            include: {
              _count: { select: { embeddings: true } },
              embeddings: { take: 1, select: { metadata: true } },
            },
            orderBy: { uploadedAt: 'desc' },
          })
        : Promise.resolve([]);

    const knowledgeBasesPromise = this.listKnowledgeBases().catch(() => []);

    const [
      marcoDocs,
      marcoEmbeddings,
      generalDocs,
      generalEmbeddings,
      refDocs,
      refEmbeddings,
      lelDocs,
      lelEmbeddings,
      lelDocuments,
      knowledgeBases,
    ] = await Promise.all([
      this.prisma.document.count({
        where: { scope: DocumentScope.METODOLOGIA, ...kbScopeFilter },
      }),
      this.prisma.embedding.count({
        where: { document: { scope: DocumentScope.METODOLOGIA, ...kbScopeFilter } },
      }),
      this.prisma.document.count({
        where: {
          scope: DocumentScope.DOCUMENTACION_GENERAL,
          ...kbScopeFilter,
        },
      }),
      this.prisma.embedding.count({
        where: {
          document: {
            scope: DocumentScope.DOCUMENTACION_GENERAL,
            ...kbScopeFilter,
          },
        },
      }),
      this.prisma.document.count({
        where: { scope: DocumentScope.ESCENARIOS_REF, ...kbScopeFilter },
      }),
      this.prisma.embedding.count({
        where: {
          document: { scope: DocumentScope.ESCENARIOS_REF, ...kbScopeFilter },
        },
      }),
      this.prisma.document.count({
        where: { scope: DocumentScope.LEL_DOMINIO },
      }),
      this.prisma.embedding.count({
        where: { document: { scope: DocumentScope.LEL_DOMINIO } },
      }),
      lelDocumentsPromise,
      knowledgeBasesPromise,
    ]);

    const projects: IndexedLelProjectStat[] = Array.isArray(lelDocuments)
      ? lelDocuments.map((doc) => ({
          projectName:
            doc.projectName ||
            (doc.embeddings?.[0]?.metadata as any)?.projectName ||
            String(doc.title || '')
              .replace(/^LEL\s*-\s*/i, '')
              .trim() ||
            doc.title,
          documentId: doc.id,
          title: doc.title,
          sourceFormat: doc.sourceFormat || 'md',
          symbolsCount: doc._count?.embeddings ?? 0,
          uploadedAt: doc.uploadedAt,
        }))
      : [];

    const totalKbDocs = marcoDocs + generalDocs + refDocs;
    const totalKbEmbeddings = marcoEmbeddings + generalEmbeddings + refEmbeddings;

    return {
      totalDocuments: totalKbDocs + lelDocs,
      totalEmbeddings: totalKbEmbeddings + lelEmbeddings,
      activeKnowledgeBaseId: cleanKbId,
      byType: {
        MARCO_TEORICO: {
          documents: marcoDocs,
          embeddings: marcoEmbeddings,
        },
        DOCUMENTACION_GENERAL: {
          documents: generalDocs,
          embeddings: generalEmbeddings,
        },
        ESCENARIOS_REF: {
          documents: refDocs,
          embeddings: refEmbeddings,
        },
        LEL: {
          documents: lelDocs,
          embeddings: lelEmbeddings,
        },
      },
      knowledgeBases,
      projects,
    };
  }
}
