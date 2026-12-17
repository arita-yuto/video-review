import { PrismaTypes } from "@/lib/db-types";
import { VideoReviewStorage } from "@/server/lib/storage";
import { getApiSecretHash, invalidateSecret, Secrets } from "@/server/lib/token";
import { createRoute } from "@hono/zod-openapi";
import { createRouter } from "@/server/lib/openapi/router";
import { z } from "zod";
import { hash, randomBytes } from "crypto";
import { getResolutionPresets } from "@/server/lib/integrations/general";
import { downscaledVideoKey, filmstripKey } from "@/lib/storage-key";
import { FILMSTRIP_TILES_PER_SHEET, parseFilmstrip } from "@/lib/filmstrip";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { JobStatus, ProcessingStepKind } from "@prisma/client";
import { keepFolders } from "@/server/lib/videos/folders";

const DeleteQuerySchema = z.object({
    videoId: z.string().optional(),
    deleted: z.string().transform(v => v === "true").optional(),
});

const PurgeQuerySchema = z.object({
    videoId: z.string().optional(),
    revision: z.string().transform(v => parseInt(v)).optional(),
});

const ReencodeBodySchema = z.object({
    videoId: z.string().min(1),
});

export const maintenanceRouter = createRouter()
    .openapi(createRoute({
        method: "post",
        summary: "Update video delete flag",
        description: "Update video delete flag. deleted = true means logically deleted (hidden from UI, not physically removed)",
        path: "video/delete",
        request: {
            body: {
                content: {
                    "application/json": {
                        schema: DeleteQuerySchema,
                    },
                },
            },
        },
        responses: {
            200: {
                description: "The video has been successfully deleted.",
            },
            403: {
                description: "Forbidden",
            }
        },
    }), async (c) => {
        const db = c.get("db");
        const body = c.req.valid("json");
        const { videoId, deleted } = body;

        if (videoId === undefined || deleted === undefined) {
            return c.json({ error: "missing required fields" }, 400);
        }

        const video = await db.video.findUnique({
            where: { id: videoId },
        });

        if (!video) {
            return c.json({ error: "video not found" }, 404);
        }

        await db.video.update({
            where: { id: videoId },
            data: { deleted },
        });

        // A restored video is back in the list, and its folder with it even if that was deleted meanwhile.
        if (!deleted) {
            await keepFolders(db, [video.folderKey]);
        }

        return c.json({ success: true, videoId: videoId }, { status: 200 });
    })
    .openapi(createRoute({
        method: "post",
        summary: "Delete actual video files and mark all related VideoRevision as deleted",
        description: "Repoints the video at its newest surviving revision, or marks it deleted when none is left.",
        path: "video/purge",
        request: {
            body: {
                content: {
                    "application/json": {
                        schema: PurgeQuerySchema,
                    },
                },
            },
        },
        responses: {
            200: {
                description: "The video revision has been successfully deleted.",
            },
            207: {
                description: "Marked as deleted, but failed to delete actual files"
            },
            403: {
                description: "Forbidden",
            }
        },
    }), async (c) => {
        const db = c.get("db");
        const body = c.req.valid("json");
        const { videoId, revision } = body;

        if (videoId === undefined || revision === undefined) {
            return c.json({ error: "missing required fields" }, 400);
        }

        const whereVideoRevision: PrismaTypes.VideoRevisionWhereUniqueInput = {
            videoId_revision: { videoId, revision },
        }

        const videoRevision = await db.videoRevision.findUnique({
            where: whereVideoRevision,
        });

        if (!videoRevision) {
            return c.json({ error: "video not found" }, 404);
        }

        await db.$transaction(async (tx) => {
            // Concurrent purges on the same video would each miss the other's revision and
            // write a wrong pointer below.
            // eslint-disable-next-line no-restricted-syntax, local/raw-sql-visibility -- Prisma has no row lock (FOR UPDATE); admin only, and the lock returns no row to the caller
            await tx.$executeRaw`SELECT id FROM "Video" WHERE id = ${videoId} FOR UPDATE`;

            await tx.videoRevision.update({
                where: { id: videoRevision.id },
                data: { deleted: true },
            });

            const newest = await tx.videoRevision.findFirst({
                where: { videoId, deleted: false },
                orderBy: { revision: "desc" },
                select: { revision: true, uploadedAt: true },
            });

            // Players and thumbnails follow latestRevisionNum, so it must never name a purged revision.
            await tx.video.update({
                where: { id: videoId },
                data: newest
                    ? { latestRevisionNum: newest.revision, latestUpdatedAt: newest.uploadedAt }
                    // The record stays: a re-upload of the same title picks its comments back up.
                    : { latestRevisionNum: null, deleted: true },
            });
        });

        try {
            const ret = await VideoReviewStorage.deleteObject(videoRevision.filePath);
            for (const res of await getResolutionPresets()) {
                const derivedStorageKey = downscaledVideoKey(videoRevision.filePath, res);
                await VideoReviewStorage.deleteObject(derivedStorageKey);
            }

            const filmstrip = parseFilmstrip(videoRevision.filmstrip);
            if (filmstrip) {
                const sheets = Math.ceil(filmstrip.count / FILMSTRIP_TILES_PER_SHEET);
                for (let sheet = 0; sheet < sheets; sheet++) {
                    await VideoReviewStorage.deleteObject(filmstripKey(videoRevision.filePath, sheet));
                }
            }

            if (!ret) {
                throw new Error("delete failed");
            }
        } catch {
            return c.json({
                warning: "VideoRevision marked as deleted, but failed to delete actual files",
                videoId,
                revision,
            }, 207)
        }

        return c.json({ success: true, videoId, revision }, { status: 200 });
    })
    .openapi(createRoute({
        method: "post",
        summary: "Requeue the downscaled steps of a video",
        description: "Sets the finished downscaled step of every processed revision back to pending, so a worker encodes it again.",
        path: "video/reencode",
        request: {
            body: {
                content: {
                    "application/json": {
                        schema: ReencodeBodySchema,
                    },
                },
            },
        },
        responses: {
            200: {
                description: "The number of steps set back to pending",
                content: {
                    "application/json": {
                        schema: z.object({ requeued: z.number() }),
                    },
                },
            },
            400: errorResponse("Invalid body"),
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
            404: errorResponse("Video not found"),
        },
    }), async (c) => {
        const db = c.get("db");
        const { videoId } = c.req.valid("json");

        const video = await db.video.findUnique({
            where: { id: videoId },
            select: { deleted: true },
        });

        if (!video || video.deleted) {
            return c.json({ error: "video not found" }, 404);
        }

        // A revision without a job is skipped: the worker takes it as a new upload.
        const jobs = await db.videoProcessingJob.findMany({
            where: { videoRevision: { videoId, deleted: false } },
            select: {
                id: true,
                steps: {
                    where: { kind: ProcessingStepKind.downscaled },
                    select: { id: true },
                },
            },
        });

        // A running step is left alone, so the worker on it is not joined by a second encode.
        const updated = await db.videoProcessingStep.updateMany({
            where: {
                jobId: { in: jobs.map((job) => job.id) },
                kind: ProcessingStepKind.downscaled,
                status: { in: [JobStatus.succeeded, JobStatus.failed, JobStatus.skipped] },
            },
            data: { status: JobStatus.pending, error: null },
        });

        // Jobs that had not succeeded when steps were introduced have no downscaled row.
        const created = await db.videoProcessingStep.createMany({
            data: jobs
                .filter((job) => job.steps.length === 0)
                .map((job) => ({ jobId: job.id, kind: ProcessingStepKind.downscaled, status: JobStatus.pending })),
            skipDuplicates: true,
        });

        return c.json({ requeued: updated.count + created.count }, 200);
    })
    .openapi(createRoute({
        method: "post",
        summary: "rotate token",
        path: "/api-token/rotate",
        responses: {
            200: {
                description: "rotate api token",
                content: {
                    "application/json": {
                        schema: z.object({ token: z.string() }),
                    },
                },
            },
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
            500: errorResponse("Auth configuration is missing"),
        },
    }), async (c) => {
        const db = c.get("db");
        const apiToken = randomBytes(32).toString("hex");
        const tokenHash = hash("sha256", apiToken);
        await db.systemSecret.upsert({
            where: { key: "API_TOKEN" },
            update: { valueHash: tokenHash },
            create: { key: "API_TOKEN", valueHash: tokenHash },
        });
        invalidateSecret(Secrets.API);

        return c.json({ token: apiToken }, 200);
    })
    .openapi(createRoute({
        method: "get",
        summary: "api token status",
        path: "/api-token/status",
        responses: {
            200: {
                description: "whether an api token is configured",
                content: {
                    "application/json": {
                        schema: z.object({ configured: z.boolean() }),
                    },
                },
            },
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
        },
    }), async (c) => {
        const configured = (await getApiSecretHash()) !== undefined;
        return c.json({ configured }, 200);
    });
