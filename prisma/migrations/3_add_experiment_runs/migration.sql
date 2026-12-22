-- CreateTable: ExperimentRun (Reproducible audit & benchmark runs with ablation tracking)
CREATE TABLE IF NOT EXISTS "ExperimentRun" (
    "id" TEXT NOT NULL,
    "label" TEXT,
    "runType" TEXT NOT NULL DEFAULT 'BENCHMARK',
    "projectName" TEXT NOT NULL,
    "knowledgeBaseId" TEXT,
    "knowledgeBaseName" TEXT,
    "evaluationMode" TEXT NOT NULL DEFAULT 'HYBRID_RAG',
    "llmProvider" TEXT,
    "requestedModel" TEXT,
    "actualModel" TEXT,
    "fallbackAttempts" INTEGER NOT NULL DEFAULT 0,
    "temperature" DOUBLE PRECISION,
    "totalScenarios" INTEGER NOT NULL DEFAULT 0,
    "validScenariosCount" INTEGER NOT NULL DEFAULT 0,
    "invalidScenariosCount" INTEGER NOT NULL DEFAULT 0,
    "totalSyntaxErrors" INTEGER NOT NULL DEFAULT 0,
    "totalStructuralErrors" INTEGER NOT NULL DEFAULT 0,
    "totalWarnings" INTEGER NOT NULL DEFAULT 0,
    "totalSemanticIssues" INTEGER NOT NULL DEFAULT 0,
    "executionTimeMs" INTEGER NOT NULL DEFAULT 0,
    "resultsJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExperimentRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ExperimentRun_createdAt_idx" ON "ExperimentRun"("createdAt");
CREATE INDEX IF NOT EXISTS "ExperimentRun_evaluationMode_projectName_idx" ON "ExperimentRun"("evaluationMode", "projectName");
CREATE INDEX IF NOT EXISTS "ExperimentRun_knowledgeBaseId_idx" ON "ExperimentRun"("knowledgeBaseId");
