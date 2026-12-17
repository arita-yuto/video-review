-- CreateTable
CREATE TABLE "Folder" (
    "path" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Folder_pkey" PRIMARY KEY ("path")
);

-- Every folder that holds a video in the list, and each folder above it, becomes a folder of its own.
-- A key written by hand may hold empty segments ("a//b"); no folder ends in one.
INSERT INTO "Folder" ("path")
SELECT DISTINCT array_to_string(parts[1:depth], '/')
FROM (
    SELECT string_to_array("folderKey", '/') AS parts FROM "Video" WHERE "deleted" = false
) AS keys
CROSS JOIN LATERAL generate_series(1, array_length(parts, 1)) AS depth
WHERE parts[depth] <> ''
ON CONFLICT DO NOTHING;
