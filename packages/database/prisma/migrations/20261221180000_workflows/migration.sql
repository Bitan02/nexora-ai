-- CreateEnum
CREATE TYPE "WorkflowStatus" AS ENUM ('running', 'needs_input', 'paused', 'completed', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('pending', 'running', 'completed', 'failed', 'skipped', 'cancelled');

-- AlterTable
ALTER TABLE "agent_runs" ADD COLUMN     "purpose" TEXT NOT NULL DEFAULT 'work',
ADD COLUMN     "task_id" UUID,
ADD COLUMN     "workflow_id" UUID;

-- CreateTable
CREATE TABLE "workflows" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "goal" TEXT NOT NULL,
    "is_private" BOOLEAN NOT NULL DEFAULT false,
    "status" "WorkflowStatus" NOT NULL DEFAULT 'running',
    "budget_usd" DECIMAL(10,4) NOT NULL,
    "assumptions" JSONB NOT NULL DEFAULT '[]',
    "questions" JSONB NOT NULL DEFAULT '[]',
    "answer" TEXT,
    "reviews" INTEGER NOT NULL DEFAULT 0,
    "output" JSONB,
    "error_kind" TEXT,
    "error" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "retried_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "workflows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tasks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "depends_on" INTEGER[],
    "title" TEXT NOT NULL,
    "agent_key" TEXT NOT NULL,
    "instruction" TEXT NOT NULL,
    "acceptance" TEXT NOT NULL,
    "status" "TaskStatus" NOT NULL DEFAULT 'pending',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "feedback" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_outbox" (
    "id" BIGSERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "ref_id" UUID NOT NULL,
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "workflows_business_id_created_at_idx" ON "workflows"("business_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "workflows_workspace_id_idx" ON "workflows"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "workflows_id_business_id_key" ON "workflows"("id", "business_id");

-- CreateIndex
CREATE INDEX "tasks_business_id_created_at_idx" ON "tasks"("business_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "tasks_workspace_id_idx" ON "tasks"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_id_business_id_key" ON "tasks"("id", "business_id");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_workflow_id_position_key" ON "tasks"("workflow_id", "position");

-- CreateIndex
CREATE INDEX "job_outbox_available_at_idx" ON "job_outbox"("available_at");

-- CreateIndex
CREATE INDEX "agent_runs_workflow_id_idx" ON "agent_runs"("workflow_id");

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_workflow_id_business_id_fkey" FOREIGN KEY ("workflow_id", "business_id") REFERENCES "workflows"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_task_id_business_id_fkey" FOREIGN KEY ("task_id", "business_id") REFERENCES "tasks"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workflow_id_business_id_fkey" FOREIGN KEY ("workflow_id", "business_id") REFERENCES "workflows"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ===== NEXORA: grants and RLS =====
GRANT SELECT, INSERT, UPDATE ON workflows, tasks TO nexora_app;
ALTER TABLE workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE workflows FORCE ROW LEVEL SECURITY;
CREATE POLICY workflows_tenant ON workflows FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY tasks_tenant ON tasks FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));

-- Ids only, no content, so no RLS: the relay must see the jobs of every tenant.
-- UPDATE is needed for SELECT ... FOR UPDATE SKIP LOCKED.
GRANT SELECT, INSERT, UPDATE, DELETE ON job_outbox TO nexora_app;
GRANT USAGE ON SEQUENCE job_outbox_id_seq TO nexora_app;
