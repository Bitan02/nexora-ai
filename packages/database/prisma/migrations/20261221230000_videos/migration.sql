-- CreateEnum
CREATE TYPE "VideoStage" AS ENUM ('idle', 'writing', 'rendering');

-- CreateTable
CREATE TABLE "videos" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "brief" TEXT NOT NULL,
    "is_private" BOOLEAN NOT NULL DEFAULT false,
    "format" TEXT NOT NULL,
    "voice" TEXT NOT NULL,
    "accent" CHAR(7) NOT NULL,
    "target_seconds" INTEGER NOT NULL,
    "scenes" JSONB,
    "unverified" JSONB NOT NULL DEFAULT '[]',
    "version" INTEGER NOT NULL DEFAULT 1,
    "stage" "VideoStage" NOT NULL DEFAULT 'idle',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "rendered_version" INTEGER,
    "duration_ms" INTEGER,
    "size_bytes" INTEGER,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "videos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "video_photos" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "video_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "content" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "video_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "video_files" (
    "video_id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "content" BYTEA NOT NULL,

    CONSTRAINT "video_files_pkey" PRIMARY KEY ("video_id")
);

-- CreateIndex
CREATE INDEX "videos_business_id_created_at_idx" ON "videos"("business_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "videos_workspace_id_idx" ON "videos"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "videos_id_business_id_key" ON "videos"("id", "business_id");

-- CreateIndex
CREATE INDEX "video_photos_video_id_idx" ON "video_photos"("video_id");

-- CreateIndex
CREATE INDEX "video_photos_workspace_id_idx" ON "video_photos"("workspace_id");

-- CreateIndex
CREATE INDEX "video_files_workspace_id_idx" ON "video_files"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "video_files_video_id_business_id_key" ON "video_files"("video_id", "business_id");

-- AddForeignKey
ALTER TABLE "videos" ADD CONSTRAINT "videos_business_id_workspace_id_fkey" FOREIGN KEY ("business_id", "workspace_id") REFERENCES "businesses"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_photos" ADD CONSTRAINT "video_photos_video_id_business_id_fkey" FOREIGN KEY ("video_id", "business_id") REFERENCES "videos"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_files" ADD CONSTRAINT "video_files_video_id_business_id_fkey" FOREIGN KEY ("video_id", "business_id") REFERENCES "videos"("id", "business_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ===== NEXORA: storage, grants and RLS =====
-- Already compressed data; stored plainly, so a player can read a part without unpacking the whole file.
ALTER TABLE video_files ALTER COLUMN content SET STORAGE EXTERNAL;
ALTER TABLE video_photos ALTER COLUMN content SET STORAGE EXTERNAL;

GRANT SELECT, INSERT, UPDATE, DELETE ON videos, video_files TO nexora_app;
GRANT SELECT, INSERT, DELETE ON video_photos TO nexora_app;
ALTER TABLE videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE videos FORCE ROW LEVEL SECURITY;
CREATE POLICY videos_tenant ON videos FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
ALTER TABLE video_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE video_photos FORCE ROW LEVEL SECURITY;
CREATE POLICY video_photos_tenant ON video_photos FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
ALTER TABLE video_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE video_files FORCE ROW LEVEL SECURITY;
CREATE POLICY video_files_tenant ON video_files FOR ALL
  USING (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()))
  WITH CHECK (workspace_id = app_workspace_id() AND (app_business_id() IS NULL OR business_id = app_business_id()));
