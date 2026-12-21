-- AlterTable
ALTER TABLE "business_profiles" ADD COLUMN     "finance_shared" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "outbound_actions" ADD COLUMN     "ticket_id" UUID,
ALTER COLUMN "lead_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "finance_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "amount" DECIMAL(14,2) NOT NULL,
    "import_key" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "finance_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_budgets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "monthly_limit" DECIMAL(14,2) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "finance_budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tickets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "subject" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL DEFAULT '',
    "email" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "category" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "summary" TEXT NOT NULL DEFAULT '',
    "draft" TEXT NOT NULL DEFAULT '',
    "unverified" JSONB NOT NULL DEFAULT '[]',
    "stage" TEXT NOT NULL DEFAULT 'idle',
    "error" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "first_answered_at" TIMESTAMPTZ(6),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ticket_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ticket_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "procedures" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT '',
    "steps" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "memory_id" UUID,
    "origin" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "procedures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "finance_entries_business_id_date_idx" ON "finance_entries"("business_id", "date" DESC);

-- CreateIndex
CREATE INDEX "finance_entries_workspace_id_idx" ON "finance_entries"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_entries_business_id_import_key_key" ON "finance_entries"("business_id", "import_key");

-- CreateIndex
CREATE INDEX "finance_budgets_workspace_id_idx" ON "finance_budgets"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_budgets_business_id_category_key" ON "finance_budgets"("business_id", "category");

-- CreateIndex
CREATE INDEX "tickets_business_id_status_created_at_idx" ON "tickets"("business_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "tickets_workspace_id_idx" ON "tickets"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "tickets_id_business_id_key" ON "tickets"("id", "business_id");

-- CreateIndex
CREATE INDEX "ticket_messages_ticket_id_created_at_idx" ON "ticket_messages"("ticket_id", "created_at");

-- CreateIndex
CREATE INDEX "ticket_messages_workspace_id_idx" ON "ticket_messages"("workspace_id");

-- CreateIndex
CREATE INDEX "procedures_business_id_created_at_idx" ON "procedures"("business_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "procedures_workspace_id_idx" ON "procedures"("workspace_id");

-- CreateIndex
CREATE INDEX "outbound_actions_ticket_id_idx" ON "outbound_actions"("ticket_id");

-- AddForeignKey
ALTER TABLE "outbound_actions" ADD CONSTRAINT "outbound_actions_ticket_id_business_id_fkey" FOREIGN KEY ("ticket_id", "business_id") REFERENCES "tickets"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_budgets" ADD CONSTRAINT "finance_budgets_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_messages" ADD CONSTRAINT "ticket_messages_ticket_id_business_id_fkey" FOREIGN KEY ("ticket_id", "business_id") REFERENCES "tickets"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;



-- ===== NEXORA: checks, grants and RLS =====
ALTER TABLE outbound_actions ADD CONSTRAINT outbound_actions_one_target CHECK ((lead_id IS NULL) <> (ticket_id IS NULL));
ALTER TABLE finance_entries ADD CONSTRAINT finance_entries_kind CHECK (kind IN ('income', 'expense')), ADD CONSTRAINT finance_entries_amount CHECK (amount > 0);
ALTER TABLE finance_budgets ADD CONSTRAINT finance_budgets_limit CHECK (monthly_limit > 0);

GRANT SELECT, INSERT, UPDATE, DELETE ON finance_entries, finance_budgets, tickets, procedures TO nexora_app;
-- What was said in a ticket can be added to, not rewritten. It disappears together with the ticket.
GRANT SELECT, INSERT ON ticket_messages TO nexora_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['finance_entries', 'finance_budgets', 'tickets', 'ticket_messages', 'procedures'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL
      USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
      WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))', t || '_tenant', t);
  END LOOP;
END $$;
