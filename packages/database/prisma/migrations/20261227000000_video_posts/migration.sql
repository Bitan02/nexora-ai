-- CreateTable
CREATE TABLE "video_posts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "video_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "caption" TEXT NOT NULL,
    "ai_label" BOOLEAN NOT NULL,
    "version" INTEGER NOT NULL,
    "content_hash" CHAR(64) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "container_id" TEXT,
    "external_id" TEXT,
    "url" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "video_posts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "video_posts_video_id_created_at_idx" ON "video_posts"("video_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "video_posts_business_id_created_at_idx" ON "video_posts"("business_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "video_posts_workspace_id_idx" ON "video_posts"("workspace_id");

-- AddForeignKey
ALTER TABLE "video_posts" ADD CONSTRAINT "video_posts_video_id_business_id_fkey" FOREIGN KEY ("video_id", "business_id") REFERENCES "videos"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ===== NEXORA: grants and RLS =====
-- What was approved can't be changed by the app afterwards, only what became of it.
GRANT SELECT, INSERT, DELETE ON video_posts TO nexora_app;
GRANT UPDATE (status, container_id, external_id, url, error, updated_at) ON video_posts TO nexora_app;
ALTER TABLE video_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE video_posts FORCE ROW LEVEL SECURITY;
CREATE POLICY video_posts_tenant ON video_posts FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
