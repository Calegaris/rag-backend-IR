import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { EvaluationMode } from '../validator/validator.types';

export interface SaveExperimentInput {
  label?: string;
  runType: 'SINGLE' | 'BENCHMARK';
  projectName: string;
  knowledgeBaseId?: string | null;
  knowledgeBaseName?: string | null;
  evaluationMode: EvaluationMode;
  llmProvider?: string | null;
  requestedModel?: string | null;
  actualModel?: string | null;
  fallbackAttempts?: number;
  temperature?: number | null;
  totalScenarios: number;
  validScenariosCount: number;
  invalidScenariosCount: number;
  totalSyntaxErrors: number;
  totalStructuralErrors: number;
  totalWarnings: number;
  totalSemanticIssues: number;
  executionTimeMs: number;
  resultsJson: unknown;
}

export interface ExperimentRunSummary {
  id: string;
  label: string | null;
  runType: string;
  projectName: string;
  knowledgeBaseId: string | null;
  knowledgeBaseName: string | null;
  evaluationMode: string;
  llmProvider: string | null;
  requestedModel: string | null;
  actualModel: string | null;
  fallbackAttempts: number;
  temperature: number | null;
  totalScenarios: number;
  validScenariosCount: number;
  invalidScenariosCount: number;
  totalSyntaxErrors: number;
  totalStructuralErrors: number;
  totalWarnings: number;
  totalSemanticIssues: number;
  executionTimeMs: number;
  createdAt: Date;
}

export function resolveEvaluationMode(
  explicitMode?: EvaluationMode,
  enableSemantic?: boolean,
): EvaluationMode {
  if (explicitMode) return explicitMode;
  if (enableSemantic === false) return 'DETERMINISTIC_ONLY';
  return 'HYBRID_RAG';
}

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

@Injectable()
export class ExperimentService {
  private readonly logger = new Logger(ExperimentService.name);

  constructor(private readonly prisma: PrismaService) {}

  async resolveKnowledgeBaseName(
    knowledgeBaseId?: string | null,
  ): Promise<string | null> {
    const kbModel = (this.prisma as any)?.knowledgeBase;
    if (!kbModel || typeof kbModel.findUnique !== 'function') {
      return null;
    }

    try {
      if (knowledgeBaseId?.trim()) {
        const kb = await kbModel.findUnique({
          where: { id: knowledgeBaseId.trim() },
          select: { name: true },
        });
        return kb?.name ?? null;
      }

      if (typeof kbModel.findFirst === 'function') {
        const defaultKb = await kbModel.findFirst({
          where: { isDefault: true },
          select: { name: true },
        });
        return defaultKb?.name ?? null;
      }
      return null;
    } catch {
      return null;
    }
  }

  async saveExperimentRun(input: SaveExperimentInput): Promise<string | undefined> {
    const expModel = (this.prisma as any)?.experimentRun;
    if (!expModel || typeof expModel.create !== 'function') {
      return undefined;
    }

    try {
      const created = await expModel.create({
        data: {
          label: input.label?.trim() || null,
          runType: input.runType,
          projectName: input.projectName,
          knowledgeBaseId: input.knowledgeBaseId ?? null,
          knowledgeBaseName: input.knowledgeBaseName ?? null,
          evaluationMode: input.evaluationMode,
          llmProvider: input.llmProvider ?? null,
          requestedModel: input.requestedModel ?? null,
          actualModel: input.actualModel ?? null,
          fallbackAttempts: input.fallbackAttempts ?? 0,
          temperature: input.temperature ?? null,
          totalScenarios: input.totalScenarios,
          validScenariosCount: input.validScenariosCount,
          invalidScenariosCount: input.invalidScenariosCount,
          totalSyntaxErrors: input.totalSyntaxErrors,
          totalStructuralErrors: input.totalStructuralErrors,
          totalWarnings: input.totalWarnings,
          totalSemanticIssues: input.totalSemanticIssues,
          executionTimeMs: input.executionTimeMs,
          resultsJson: input.resultsJson as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      return created?.id;
    } catch (err) {
      this.logger.warn(
        `Could not persist ExperimentRun: ${(err as Error).message}`,
      );
      return undefined;
    }
  }

  async listExperimentRuns(limit = 30): Promise<ExperimentRunSummary[]> {
    const safeLimit = Math.min(Math.max(limit || 30, 1), 100);
    return this.prisma.experimentRun.findMany({
      take: safeLimit,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        label: true,
        runType: true,
        projectName: true,
        knowledgeBaseId: true,
        knowledgeBaseName: true,
        evaluationMode: true,
        llmProvider: true,
        requestedModel: true,
        actualModel: true,
        fallbackAttempts: true,
        temperature: true,
        totalScenarios: true,
        validScenariosCount: true,
        invalidScenariosCount: true,
        totalSyntaxErrors: true,
        totalStructuralErrors: true,
        totalWarnings: true,
        totalSemanticIssues: true,
        executionTimeMs: true,
        createdAt: true,
      },
    });
  }

  async getExperimentRun(id: string) {
    const run = await this.prisma.experimentRun.findUnique({
      where: { id },
    });
    if (!run) {
      throw new NotFoundException(
        `No se encontró el experimento con ID "${id}".`,
      );
    }
    return run;
  }

  async deleteExperimentRun(id: string): Promise<{ deletedId: string }> {
    const existing = await this.prisma.experimentRun.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(
        `No se encontró el experimento con ID "${id}".`,
      );
    }
    await this.prisma.experimentRun.delete({ where: { id } });
    return { deletedId: id };
  }

  buildCsvScenarios(run: any): string {
    const headers = [
      'run_id',
      'created_at',
      'label',
      'evaluation_mode',
      'knowledge_base',
      'project_name',
      'llm_provider',
      'requested_model',
      'actual_model',
      'fallback_attempts',
      'scenario_number',
      'scenario_title',
      'scenario_type',
      'is_valid',
      'syntax_errors',
      'structural_errors',
      'warnings',
      'semantic_issues',
      'rag_marco_chunks',
      'rag_lel_symbols_count',
      'execution_time_ms',
    ];

    const results = run?.resultsJson as any;
    const scenarios: any[] = Array.isArray(results?.scenarios)
      ? results.scenarios
      : [];

    const rows = scenarios.map((s) =>
      [
        run.id,
        new Date(run.createdAt).toISOString(),
        run.label ?? '',
        run.evaluationMode,
        run.knowledgeBaseName ?? '',
        run.projectName,
        run.llmProvider ?? '',
        run.requestedModel ?? '',
        run.actualModel ?? '',
        run.fallbackAttempts ?? 0,
        s.scenarioNumber ?? '',
        s.title ?? '',
        s.type ?? '',
        s.isValid ? 'true' : 'false',
        s.summary?.syntaxErrorsCount ?? 0,
        s.summary?.structuralErrorsCount ?? 0,
        s.summary?.warningsCount ?? 0,
        s.summary?.semanticIssuesCount ?? 0,
        s.ragContextUsed?.marcoTeoricoChunks ?? 0,
        Array.isArray(s.ragContextUsed?.lelSymbols)
          ? s.ragContextUsed.lelSymbols.length
          : 0,
        s.executionTimeMs ?? 0,
      ]
        .map(escapeCsvCell)
        .join(','),
    );

    return '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
  }

  buildCsvDefects(run: any): string {
    const headers = [
      'run_id',
      'evaluation_mode',
      'knowledge_base',
      'project_name',
      'actual_model',
      'scenario_number',
      'scenario_title',
      'source',
      'rule_or_code',
      'severity',
      'component_or_field',
      'episode_number',
      'rag_reference',
      'message',
      'suggestion',
    ];

    const results = run?.resultsJson as any;
    const scenarios: any[] = Array.isArray(results?.scenarios)
      ? results.scenarios
      : [];

    const rows: string[] = [];

    for (const s of scenarios) {
      const detList: any[] = Array.isArray(s.validations?.deterministic)
        ? s.validations.deterministic
        : [];
      for (const d of detList) {
        rows.push(
          [
            run.id,
            run.evaluationMode,
            run.knowledgeBaseName ?? '',
            run.projectName,
            run.actualModel ?? '',
            s.scenarioNumber ?? '',
            s.title ?? '',
            'DETERMINISTIC',
            d.ruleId ?? '',
            d.severity ?? '',
            d.field ?? '',
            d.line ?? '',
            '',
            d.message ?? '',
            d.suggestion ?? '',
          ]
            .map(escapeCsvCell)
            .join(','),
        );
      }

      const semList: any[] = Array.isArray(s.validations?.semantic)
        ? s.validations.semantic
        : [];
      for (const sem of semList) {
        rows.push(
          [
            run.id,
            run.evaluationMode,
            run.knowledgeBaseName ?? '',
            run.projectName,
            run.actualModel ?? '',
            s.scenarioNumber ?? '',
            s.title ?? '',
            'SEMANTIC',
            sem.code ?? '',
            sem.severity ?? '',
            sem.component ?? '',
            sem.episodeNumber ?? '',
            sem.ragReference ?? '',
            sem.message ?? '',
            sem.suggestion ?? '',
          ]
            .map(escapeCsvCell)
            .join(','),
        );
      }
    }

    return '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
  }
}
