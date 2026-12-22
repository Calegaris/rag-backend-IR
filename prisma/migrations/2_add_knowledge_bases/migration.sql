-- Extend DocumentScope enum with DOCUMENTACION_GENERAL
ALTER TYPE "DocumentScope" ADD VALUE IF NOT EXISTS 'DOCUMENTACION_GENERAL';

-- CreateTable: KnowledgeBase (Independent methodological / documentary corpora)
CREATE TABLE IF NOT EXISTS "KnowledgeBase" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeBase_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "KnowledgeBase_name_key" ON "KnowledgeBase"("name");

-- Seed default KnowledgeBase for existing methodology/reference documents
INSERT INTO "KnowledgeBase" ("id", "name", "description", "isDefault", "createdAt", "updatedAt")
VALUES (
    'kb-default-hadad-calegari',
    'Corpus Base (Hadad / Calegari)',
    'Base metodológica inicial con las reglas oficiales de Escenarios y Checklist v3.',
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
)
ON CONFLICT ("id") DO NOTHING;

-- AlterTable: Document (link non-LEL docs to KnowledgeBase; store indexed projectName & sourceFormat)
ALTER TABLE "Document" ADD COLUMN IF NOT EXISTS "knowledgeBaseId" TEXT;
ALTER TABLE "Document" ADD COLUMN IF NOT EXISTS "projectName" TEXT;
ALTER TABLE "Document" ADD COLUMN IF NOT EXISTS "sourceFormat" TEXT NOT NULL DEFAULT 'md';

-- Backfill existing methodology/reference documents to the default KnowledgeBase
UPDATE "Document"
SET "knowledgeBaseId" = 'kb-default-hadad-calegari'
WHERE "knowledgeBaseId" IS NULL
  AND "scope" IN ('METODOLOGIA', 'ESCENARIOS_REF');

-- Backfill projectName for existing LEL documents from Embedding metadata or title
UPDATE "Document" d
SET "projectName" = COALESCE(
    (
        SELECT e."metadata"->>'projectName'
        FROM "Embedding" e
        WHERE e."documentId" = d."id"
          AND e."metadata"->>'projectName' IS NOT NULL
        LIMIT 1
    ),
    NULLIF(TRIM(REGEXP_REPLACE(d."title", '^LEL\s*-\s*', '', 'i')), '')
)
WHERE d."scope" = 'LEL_DOMINIO'
  AND d."projectName" IS NULL;

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'Document_knowledgeBaseId_fkey'
    ) THEN
        ALTER TABLE "Document"
        ADD CONSTRAINT "Document_knowledgeBaseId_fkey"
        FOREIGN KEY ("knowledgeBaseId") REFERENCES "KnowledgeBase"("id")
        ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Document_knowledgeBaseId_scope_idx" ON "Document"("knowledgeBaseId", "scope");
CREATE INDEX IF NOT EXISTS "Document_projectName_scope_idx" ON "Document"("projectName", "scope");

-- Create pgvector HNSW index for faster cosine similarity search (pgvector >= 0.5.0)
CREATE INDEX IF NOT EXISTS "Embedding_vector_hnsw_idx"
    ON "Embedding"
    USING hnsw ("vector" vector_cosine_ops);
