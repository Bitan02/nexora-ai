-- Needs a database owner that may create extensions (true for the local Postgres and for RDS).
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('processing', 'ready', 'failed');

-- CreateTable
CREATE TABLE "knowledge_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "checksum" CHAR(64) NOT NULL,
    "is_private" BOOLEAN NOT NULL DEFAULT false,
    "status" "DocumentStatus" NOT NULL DEFAULT 'processing',
    "error" TEXT,
    "note" TEXT,
    "index_attempts" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "knowledge_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_files" (
    "document_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "content" BYTEA NOT NULL,

    CONSTRAINT "knowledge_files_pkey" PRIMARY KEY ("document_id")
);

-- CreateTable
CREATE TABLE "business_memories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "is_private" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "index_attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "business_memories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_memory_versions" (
    "memory_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_memory_versions_pkey" PRIMARY KEY ("memory_id","version")
);

-- CreateTable
CREATE TABLE "knowledge_chunks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "document_id" UUID,
    "memory_id" UUID,
    "ordinal" INTEGER NOT NULL,
    "page" INTEGER,
    "content" TEXT NOT NULL,
    "is_private" BOOLEAN NOT NULL,
    "embedding" vector(768),
    "embedding_model" TEXT,
    "words" tsvector GENERATED ALWAYS AS (to_tsvector('english', "content")) STORED,

    CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "knowledge_documents_business_id_created_at_idx" ON "knowledge_documents"("business_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "knowledge_documents_workspace_id_idx" ON "knowledge_documents"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_documents_id_business_id_key" ON "knowledge_documents"("id", "business_id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_documents_business_id_checksum_key" ON "knowledge_documents"("business_id", "checksum");

-- CreateIndex
CREATE INDEX "knowledge_files_workspace_id_idx" ON "knowledge_files"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_files_document_id_business_id_key" ON "knowledge_files"("document_id", "business_id");

-- CreateIndex
CREATE INDEX "business_memories_business_id_created_at_idx" ON "business_memories"("business_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "business_memories_workspace_id_idx" ON "business_memories"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "business_memories_id_business_id_key" ON "business_memories"("id", "business_id");

-- CreateIndex
CREATE INDEX "business_memory_versions_workspace_id_idx" ON "business_memory_versions"("workspace_id");

-- CreateIndex
CREATE INDEX "knowledge_chunks_business_id_idx" ON "knowledge_chunks"("business_id");

-- CreateIndex
CREATE INDEX "knowledge_chunks_document_id_idx" ON "knowledge_chunks"("document_id");

-- CreateIndex
CREATE INDEX "knowledge_chunks_memory_id_idx" ON "knowledge_chunks"("memory_id");

-- CreateIndex
CREATE INDEX "knowledge_chunks_workspace_id_idx" ON "knowledge_chunks"("workspace_id");

-- CreateIndex
CREATE INDEX "knowledge_chunks_words_idx" ON "knowledge_chunks" USING GIN ("words");

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_files" ADD CONSTRAINT "knowledge_files_document_id_business_id_fkey" FOREIGN KEY ("document_id", "business_id") REFERENCES "knowledge_documents"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_memories" ADD CONSTRAINT "business_memories_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_memory_versions" ADD CONSTRAINT "business_memory_versions_memory_id_business_id_fkey" FOREIGN KEY ("memory_id", "business_id") REFERENCES "business_memories"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_document_id_business_id_fkey" FOREIGN KEY ("document_id", "business_id") REFERENCES "knowledge_documents"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_memory_id_business_id_fkey" FOREIGN KEY ("memory_id", "business_id") REFERENCES "business_memories"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ===== NEXORA: rules, grants and RLS =====
ALTER TABLE knowledge_chunks ADD CONSTRAINT knowledge_chunks_one_owner CHECK (num_nonnulls(document_id, memory_id) = 1);

-- No vector index on purpose: searches cover one business (some thousand pieces at most), where an exact scan is
-- fast and never misses a match. An approximate index filtered by tenant can.

-- Deleting a document or memory removes its file, pieces and versions through the foreign keys.
GRANT SELECT, INSERT, UPDATE, DELETE ON knowledge_documents, business_memories, knowledge_chunks TO nexora_app;
GRANT SELECT, INSERT ON knowledge_files, business_memory_versions TO nexora_app;
ALTER TABLE knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_documents FORCE ROW LEVEL SECURITY;
CREATE POLICY knowledge_documents_tenant ON knowledge_documents FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
ALTER TABLE knowledge_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_files FORCE ROW LEVEL SECURITY;
CREATE POLICY knowledge_files_tenant ON knowledge_files FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
ALTER TABLE business_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_memories FORCE ROW LEVEL SECURITY;
CREATE POLICY business_memories_tenant ON business_memories FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
ALTER TABLE business_memory_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_memory_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY business_memory_versions_tenant ON business_memory_versions FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
ALTER TABLE knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_chunks FORCE ROW LEVEL SECURITY;
CREATE POLICY knowledge_chunks_tenant ON knowledge_chunks FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
