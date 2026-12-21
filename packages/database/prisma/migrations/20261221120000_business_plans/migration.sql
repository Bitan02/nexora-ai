-- CreateTable
CREATE TABLE "business_plans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'user',
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "business_plans_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "business_plans_business_id_created_at_idx" ON "business_plans"("business_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "business_plans_workspace_id_idx" ON "business_plans"("workspace_id");

-- AddForeignKey
ALTER TABLE "business_plans" ADD CONSTRAINT "business_plans_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ===== NEXORA: grants and RLS =====
GRANT SELECT, INSERT, UPDATE, DELETE ON business_plans TO nexora_app;

ALTER TABLE business_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY business_plans_tenant ON business_plans FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
