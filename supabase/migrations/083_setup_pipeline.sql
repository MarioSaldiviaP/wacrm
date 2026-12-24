-- ============================================================
-- 083: automatic setup also builds the pipeline
--
-- A setup proposal can bring the stages this business sells through.
-- Applying it creates a new pipeline and points the agent at it; these
-- two columns remember which one it created and which one the agent used
-- before, so undoing can put that back. An existing pipeline is never
-- edited.
--
-- Additive and idempotent: two nullable columns, no data touched.
-- ============================================================

ALTER TABLE ai_setup_runs
  ADD COLUMN IF NOT EXISTS applied_pipeline_id uuid REFERENCES pipelines(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS previous_pipeline_id uuid REFERENCES pipelines(id) ON DELETE SET NULL;
