-- CreateEnum
CREATE TYPE "AgentRunStatus" AS ENUM ('queued', 'running', 'completed', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('pending', 'executed', 'rejected', 'expired');

-- AlterTable
ALTER TABLE "business_plans" ADD COLUMN     "is_private" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "agent_configurations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "agent_key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "agent_configurations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "agent_key" TEXT NOT NULL,
    "agent_version" TEXT NOT NULL,
    "status" "AgentRunStatus" NOT NULL DEFAULT 'queued',
    "instruction" TEXT NOT NULL,
    "is_private" BOOLEAN NOT NULL DEFAULT false,
    "output" JSONB,
    "error_kind" TEXT,
    "error" TEXT,
    "model" TEXT,
    "steps" INTEGER NOT NULL DEFAULT 0,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_usd" DECIMAL(14,8) NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "agent_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "seq" SERIAL NOT NULL,
    "sender" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "message_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "schema_version" SMALLINT NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approvals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "agent_key" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "risk" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "args" JSONB NOT NULL,
    "payload_hash" CHAR(64) NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'pending',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decision_reason" TEXT,
    "execution_result" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_configurations_workspace_id_idx" ON "agent_configurations"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_configurations_business_id_agent_key_key" ON "agent_configurations"("business_id", "agent_key");

-- CreateIndex
CREATE INDEX "agent_runs_business_id_created_at_idx" ON "agent_runs"("business_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "agent_runs_workspace_id_idx" ON "agent_runs"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_runs_id_business_id_key" ON "agent_runs"("id", "business_id");

-- CreateIndex
CREATE INDEX "agent_messages_run_id_seq_idx" ON "agent_messages"("run_id", "seq");

-- CreateIndex
CREATE INDEX "agent_messages_workspace_id_idx" ON "agent_messages"("workspace_id");

-- CreateIndex
CREATE INDEX "approvals_business_id_status_created_at_idx" ON "approvals"("business_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "approvals_workspace_id_idx" ON "approvals"("workspace_id");

-- AddForeignKey
ALTER TABLE "agent_configurations" ADD CONSTRAINT "agent_configurations_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_messages" ADD CONSTRAINT "agent_messages_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_messages" ADD CONSTRAINT "agent_messages_run_id_business_id_fkey" FOREIGN KEY ("run_id", "business_id") REFERENCES "agent_runs"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_run_id_business_id_fkey" FOREIGN KEY ("run_id", "business_id") REFERENCES "agent_runs"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ===== NEXORA: grants and RLS =====
GRANT SELECT, INSERT, UPDATE, DELETE ON agent_configurations TO nexora_app;
ALTER TABLE agent_configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_configurations FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_configurations_tenant ON agent_configurations FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
GRANT SELECT, INSERT, UPDATE ON agent_runs TO nexora_app;
ALTER TABLE agent_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_runs_tenant ON agent_runs FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
GRANT SELECT, INSERT ON agent_messages TO nexora_app;
ALTER TABLE agent_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY agent_messages_tenant ON agent_messages FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
GRANT SELECT, INSERT, UPDATE ON approvals TO nexora_app;
ALTER TABLE approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY approvals_tenant ON approvals FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
GRANT USAGE ON SEQUENCE agent_messages_seq_seq TO nexora_app;

-- What was requested can never change after the fact, even through the app's own connection.
REVOKE UPDATE ON approvals FROM nexora_app;
GRANT UPDATE (status, decided_by_id, decided_at, decision_reason, execution_result) ON approvals TO nexora_app;
