import { createRoute, z } from "@hono/zod-openapi";
import { createRouter } from "@/server/lib/openapi/router";
import { ContentfulStatusCode } from "hono/utils/http-status";
import { authorizeVideo } from "@/server/lib/videos/guest-access";
import { ServerError } from "@/server/lib/server-error";
import { VideoReviewStorage } from "@/server/lib/storage";
import { downscaledVideoKey } from "@/lib/storage-key";
import { getResolutionPresets } from "@/server/lib/integrations/general";

export const downloadRouter = createRouter()
    .openapi(createRoute({
        method: "get",
        summary: "Download media",
        description: "Returns the media file for download.",
        path: "/",
        request: {
            query: z.object({
                videoId: z.string().min(1),
                videoRevId: z.string().min(1).optional(),
                width: z.string().optional(),
            }),
        },
        responses: {
            200: {
                description: "Download media",
            },
            400: {
                description: "Invalid parameters",
            },
            401: {
                description: "Unauthorized",
            },
            404: {
                description: "Video revision not found",
            },
        },
    }), async (c) => {
        const db = c.get("db");
        const { videoId, videoRevId, width } = c.req.valid("query");

        try {
            await authorizeVideo(c.req.raw, "team:use", videoId);
        } catch (e) {
            if (e instanceof ServerError) {
                return c.json({ error: e.message }, e.status as ContentfulStatusCode);
            }
            return c.json({ error: "unauthorized" }, { status: 401 });
        }

        console.log(`Received download request for videoId: ${videoId}, videoRevId: ${videoRevId}, width: ${width}`);

        // Without videoRevId (e.g. the maintenance CLI's create-video-tmb) serve the latest live revision.
        const videoRev = await db.videoRevision.findFirst({
            where: videoRevId
                ? { id: videoRevId, videoId }
                : { videoId, deleted: false },
            orderBy: { revision: "desc" },
            include: {
                video: {
                    select: { title: true },
                },
            },
        });

        if (!videoRev) {
            return c.json({ error: "Video revision not found" }, { status: 404 });
        }

        let storageKey = videoRev.filePath;
        if (width) {
            const targetWidth = parseInt(width);
            if (!isNaN(targetWidth) && (await getResolutionPresets()).includes(targetWidth)) {
                storageKey = downscaledVideoKey(storageKey, targetWidth);
            }
        }

        const stream = await VideoReviewStorage.download(storageKey);
        return stream;
    });
