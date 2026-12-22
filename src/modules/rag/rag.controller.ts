import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { IngestCorpusDto } from './dto/ingest-corpus.dto';
import { IngestLelDto } from './dto/ingest-lel.dto';
import {
  CreateKnowledgeBaseDto,
  UpdateKnowledgeBaseDto,
} from './dto/knowledge-base.dto';
import { RagChatDto } from './dto/rag-chat.dto';
import { RagSearchDto } from './dto/rag-search.dto';
import {
  IngestTextDocumentDto,
  UploadDocumentBodyDto,
} from './dto/upload-document.dto';
import {
  IngestCorpusResponse,
  IngestLelResponse,
  RagChatResponse,
  RagSearchResponse,
  RagService,
  UploadedDocumentItemResult,
  UploadDocumentsResponse,
} from './rag.service';
import { UploadedFilePayload } from './services/document-extractor.service';
import {
  DocumentDetail,
  DocumentSummary,
  KnowledgeBaseSummary,
  RagStatsResponse,
} from './services/vector-store.service';

@Controller('rag')
export class RagController {
  constructor(private readonly ragService: RagService) {}

  // ============================================
  // KNOWLEDGE BASES (CORPORA) CRUD
  // ============================================

  @Get('corpora')
  async listKnowledgeBases(): Promise<KnowledgeBaseSummary[]> {
    return this.ragService.listKnowledgeBases();
  }

  @Post('corpora')
  @HttpCode(HttpStatus.CREATED)
  async createKnowledgeBase(
    @Body() dto: CreateKnowledgeBaseDto,
  ): Promise<KnowledgeBaseSummary> {
    return this.ragService.createKnowledgeBase(dto.name, dto.description);
  }

  @Patch('corpora/:id')
  async updateKnowledgeBase(
    @Param('id') id: string,
    @Body() dto: UpdateKnowledgeBaseDto,
  ): Promise<KnowledgeBaseSummary> {
    return this.ragService.updateKnowledgeBase(id, dto);
  }

  @Delete('corpora/:id')
  async deleteKnowledgeBase(
    @Param('id') id: string,
  ): Promise<{ deletedId: string; name: string }> {
    return this.ragService.deleteKnowledgeBase(id);
  }

  // ============================================
  // DOCUMENTS CRUD & MULTI-FORMAT UPLOAD
  // ============================================

  @Get('documents')
  async listDocuments(
    @Query('knowledgeBaseId') knowledgeBaseId?: string,
    @Query('scope') scope?: string,
    @Query('projectName') projectName?: string,
  ): Promise<DocumentSummary[]> {
    return this.ragService.listDocuments({
      knowledgeBaseId,
      scope,
      projectName,
    });
  }

  @Get('documents/:id')
  async getDocumentWithChunks(
    @Param('id') id: string,
  ): Promise<DocumentDetail> {
    return this.ragService.getDocumentWithChunks(id);
  }

  @Delete('documents/:id')
  async deleteDocument(
    @Param('id') id: string,
  ): Promise<{ deletedId: string; title: string }> {
    return this.ragService.deleteDocument(id);
  }

  @Post('documents/upload')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FilesInterceptor('files', 10, {
      limits: {
        fileSize: 15 * 1024 * 1024, // 15 MB per file
      },
    }),
  )
  async uploadDocuments(
    @UploadedFiles() files: UploadedFilePayload[],
    @Body() dto: UploadDocumentBodyDto,
    @Headers('x-llm-api-key') apiKey?: string,
  ): Promise<UploadDocumentsResponse> {
    return this.ragService.uploadDocuments(files, dto, apiKey);
  }

  @Post('documents/text')
  @HttpCode(HttpStatus.OK)
  async ingestTextDocument(
    @Body() dto: IngestTextDocumentDto,
    @Headers('x-llm-api-key') apiKey?: string,
  ): Promise<UploadedDocumentItemResult> {
    return this.ragService.ingestTextDocument(dto, apiKey);
  }

  // ============================================
  // LEGACY CORPUS / LEL INGESTION, SEARCH & CHAT
  // ============================================

  @Post('ingest/corpus')
  @HttpCode(HttpStatus.OK)
  async ingestCorpus(
    @Body() dto?: IngestCorpusDto,
    @Headers('x-llm-api-key') apiKey?: string,
  ): Promise<IngestCorpusResponse> {
    return this.ragService.ingestCorpus(dto, apiKey);
  }

  @Post('ingest/lel')
  @HttpCode(HttpStatus.OK)
  async ingestLel(
    @Body() dto: IngestLelDto,
    @Headers('x-llm-api-key') apiKey?: string,
  ): Promise<IngestLelResponse> {
    return this.ragService.ingestLel(dto, apiKey);
  }

  @Post('search')
  @HttpCode(HttpStatus.OK)
  async search(
    @Body() dto: RagSearchDto,
    @Headers('x-llm-api-key') apiKey?: string,
  ): Promise<RagSearchResponse> {
    return this.ragService.search(dto, apiKey);
  }

  @Post('chat')
  @HttpCode(HttpStatus.OK)
  async chat(
    @Body() dto: RagChatDto,
    @Headers('x-llm-api-key') apiKey?: string,
    @Headers('x-llm-provider') providerOverride?: string,
    @Headers('x-llm-model') modelOverride?: string,
  ): Promise<RagChatResponse> {
    return this.ragService.chat(dto, {
      apiKey,
      providerOverride,
      modelOverride,
    });
  }

  @Get('stats')
  async getStats(
    @Query('knowledgeBaseId') knowledgeBaseId?: string,
  ): Promise<RagStatsResponse> {
    return this.ragService.getStats(knowledgeBaseId);
  }
}
