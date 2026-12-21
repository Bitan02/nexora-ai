-- AlterTable
ALTER TABLE "workspace_members" ADD COLUMN     "all_businesses" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "business_plans" ADD COLUMN     "area" TEXT;

-- AlterTable
ALTER TABLE "approvals" ADD COLUMN     "rule_id" UUID;

-- CreateTable
CREATE TABLE "business_access" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "areas" TEXT[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_access_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "autonomy_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "agent_key" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "per_day" INTEGER NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),
    "ended_by_id" UUID,

    CONSTRAINT "autonomy_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "business_access_workspace_id_user_id_idx" ON "business_access"("workspace_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "business_access_business_id_user_id_key" ON "business_access"("business_id", "user_id");

-- CreateIndex
CREATE INDEX "autonomy_rules_business_id_agent_key_tool_idx" ON "autonomy_rules"("business_id", "agent_key", "tool");

-- CreateIndex
CREATE INDEX "autonomy_rules_workspace_id_idx" ON "autonomy_rules"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "autonomy_rules_id_business_id_key" ON "autonomy_rules"("id", "business_id");

-- CreateIndex
CREATE INDEX "approvals_rule_id_created_at_idx" ON "approvals"("rule_id", "created_at");

-- AddForeignKey
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_rule_id_business_id_fkey" FOREIGN KEY ("rule_id", "business_id") REFERENCES "autonomy_rules"("id", "business_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_access" ADD CONSTRAINT "business_access_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_access" ADD CONSTRAINT "business_access_workspace_id_user_id_fkey" FOREIGN KEY ("workspace_id", "user_id") REFERENCES "workspace_members"("workspace_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "autonomy_rules" ADD CONSTRAINT "autonomy_rules_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ===== NEXORA: checks, grants, RLS and existing data =====
ALTER TABLE business_access
  ADD CONSTRAINT business_access_role CHECK (role IN ('none', 'viewer', 'member', 'admin')),
  ADD CONSTRAINT business_access_areas CHECK (areas <@ ARRAY['finance', 'support', 'sales']),
  ALTER COLUMN areas SET NOT NULL;
ALTER TABLE autonomy_rules ADD CONSTRAINT autonomy_rules_per_day CHECK (per_day BETWEEN 1 AND 20);
-- One rule in force per agent and action.
CREATE UNIQUE INDEX autonomy_rules_in_force ON autonomy_rules (business_id, agent_key, tool) WHERE ended_at IS NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON business_access TO nexora_app;
-- What a rule allows can't be changed, only ended. The history stays.
GRANT SELECT, INSERT ON autonomy_rules TO nexora_app;
GRANT UPDATE (ended_at, ended_by_id) ON autonomy_rules TO nexora_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['business_access', 'autonomy_rules'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL
      USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
      WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))', t || '_tenant', t);
  END LOOP;
END $$;

-- Someone who may read the log of one business must not reach the others.
DROP POLICY audit_logs_read ON audit_logs;
CREATE POLICY audit_logs_read ON audit_logs FOR SELECT
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
CREATE INDEX audit_logs_business_id_created_at_idx ON audit_logs (business_id, created_at DESC);

-- Plans that were saved from finance results before this column existed.
UPDATE business_plans p SET area = 'finance' FROM audit_logs a
WHERE a.action = 'plan.created' AND a.target_id = p.id::text AND EXISTS (
  SELECT 1 FROM agent_runs r WHERE r.id::text = a.metadata->>'runId'
    AND (r.agent_key = 'finance' OR EXISTS (SELECT 1 FROM tasks t WHERE t.workflow_id = r.workflow_id AND t.agent_key = 'finance')));
