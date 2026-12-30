-- Compact reusable briefs for search, matching, interviews, and reports.
ALTER TABLE "Resume" ADD COLUMN "brief" JSONB;
ALTER TABLE "Job" ADD COLUMN "brief" JSONB;
