-- Apart from the enum change: PostgreSQL cannot use a new enum value in the transaction that adds it.
-- Every job of a live revision gets a pending probe step, so the worker fills in the frame rate of existing revisions.
-- Whatever the job's status: one that failed on another step can still play, and one still running was created without a probe step.
-- Deleted rows are skipped because the step picker never takes them.
INSERT INTO "VideoProcessingStep" ("id", "jobId", "kind", "status", "updatedAt")
SELECT gen_random_uuid()::text, j."id", 'probe', 'pending', CURRENT_TIMESTAMP
FROM "VideoProcessingJob" j
JOIN "VideoRevision" r ON r."id" = j."videoRevisionId"
JOIN "Video" v ON v."id" = r."videoId"
WHERE r."deleted" = false AND v."deleted" = false
  AND NOT EXISTS (SELECT 1 FROM "VideoProcessingStep" s WHERE s."jobId" = j."id" AND s."kind" = 'probe');
