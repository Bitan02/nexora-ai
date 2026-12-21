-- CreateEnum
CREATE TYPE "ProjectStage" AS ENUM ('idle', 'writing', 'checking');

-- AlterTable
ALTER TABLE "approvals" ADD COLUMN     "requested_by_id" UUID,
ALTER COLUMN "run_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "brief" TEXT NOT NULL,
    "is_private" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,
    "stage" "ProjectStage" NOT NULL DEFAULT 'idle',
    "job" INTEGER NOT NULL DEFAULT 0,
    "request" TEXT NOT NULL DEFAULT '',
    "error" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "files" JSONB NOT NULL,
    "content_hash" CHAR(64) NOT NULL,
    "summary" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "unverified" JSONB NOT NULL DEFAULT '[]',
    "check" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_publications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "files" JSONB NOT NULL,
    "repo" TEXT NOT NULL,
    "folder" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "url" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "project_publications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "projects_business_id_created_at_idx" ON "projects"("business_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "projects_workspace_id_idx" ON "projects"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_id_business_id_key" ON "projects"("id", "business_id");

-- CreateIndex
CREATE INDEX "project_versions_workspace_id_idx" ON "project_versions"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_versions_project_id_number_key" ON "project_versions"("project_id", "number");

-- CreateIndex
CREATE INDEX "project_publications_project_id_created_at_idx" ON "project_publications"("project_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "project_publications_workspace_id_idx" ON "project_publications"("workspace_id");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_versions" ADD CONSTRAINT "project_versions_project_id_business_id_fkey" FOREIGN KEY ("project_id", "business_id") REFERENCES "projects"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_publications" ADD CONSTRAINT "project_publications_project_id_business_id_fkey" FOREIGN KEY ("project_id", "business_id") REFERENCES "projects"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;



-- ===== NEXORA: grants and RLS =====
-- Versions are never changed after they were saved, except for the result of their check and confirmed claims (see packages/projects).
GRANT SELECT, INSERT, UPDATE, DELETE ON projects, project_publications TO nexora_app;
GRANT SELECT, INSERT, DELETE ON project_versions TO nexora_app;
GRANT UPDATE ("check", unverified) ON project_versions TO nexora_app;
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE ROW LEVEL SECURITY;
CREATE POLICY projects_tenant ON projects FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
ALTER TABLE project_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY project_versions_tenant ON project_versions FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
ALTER TABLE project_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_publications FORCE ROW LEVEL SECURITY;
CREATE POLICY project_publications_tenant ON project_publications FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
