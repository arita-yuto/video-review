import { createRoute, z } from "@hono/zod-openapi";
import { createRouter } from "@/server/lib/openapi/router";
import { VideoReviewStorage } from "@/server/lib/storage";
import { Readable } from "stream";
import { thumbnailKey } from "@/lib/storage-key";

const TransferBodySchema = z.object({
    videoId: z.string(),
    file: z.any().openapi({
        type: "string",
        format: "binary",
        description: "Upload file",
    }),
});

export const thumbnailRouter = createRouter("videos:manage")
    .openapi(createRoute({
        method: "put",
        summary: "Upload thumbnail",
        description: "Transfers a thumbnail to the specified storage.",
        path: "/upload",
        request: {
            body: {
                content: {
                    "multipart/form-data": {
                        schema: TransferBodySchema,
                    },
                },
            },
        },
        responses: {
            200: {description: "thumbnail transferred successfully"},
            400: {description: "Invalid parameters"},
            401: {description: "Unauthorized"},
            403: {description: "Forbidden"},
            404: {description: "Video not found"},
        },
    }), async (c) => {
        const formData = await c.req.formData();
        const videoId = formData.get("videoId") as string | null;
        if (!videoId) {
            return c.json({ error: "missing videoId" }, { status: 400 });
        }
        const file = formData.get("file") as File | null;
        if (!file) {
            return c.json({ error: "missing file" }, { status: 400 });
        }

        const video = await c.get("db").video.findUnique({ where: { id: videoId }, select: { id: true } });
        if (!video) {
            return c.json({ error: "video not found" }, { status: 404 });
        }

        const storageKey = thumbnailKey(videoId);
        const buffer = Buffer.from(await file.arrayBuffer());
        await VideoReviewStorage.directUploadFromBuffer(storageKey, Readable.from(buffer), "image/png", "public, max-age=86400, immutable");
        return c.json({ ok: true });
    });
