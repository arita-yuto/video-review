import { createRoute, z } from "@hono/zod-openapi";
import { createRouter } from "@/server/lib/openapi/router";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { userIdOf } from "@/server/lib/token";
import { authorizeVideo } from "@/server/lib/videos/guest-access";
import { visibleVideoIds } from "@/server/lib/videos/visible-videos";

export const seenRouter = createRouter()
    .openapi(createRoute({
        method: "get",
        summary: "Get seen revisions",
        description: "Returns the newest revision a user has opened of each video.",
        path: "/",
        responses: {
            200: {
                description: "The newest opened revision by video ID",
                content: {
                    "application/json": {
                        schema: z.object({ seen: z.record(z.string(), z.number().int()) }),
                    },
                },
            },
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
        },
    }), async (c) => {
        const db = c.get("db");
        const auth = c.get("auth");
        const userId = userIdOf(auth);

        const rows = await db.userVideoReadStatus.findMany({
            where: { userId, lastSeenRevision: { not: null } },
            select: { videoId: true, lastSeenRevision: true },
        });

        const visible = await visibleVideoIds(auth, rows.map((r) => r.videoId), "team:use");
        const seen = rows.filter((r) => visible.has(r.videoId));

        return c.json({ seen: Object.fromEntries(seen.map((r) => [r.videoId, r.lastSeenRevision!])) }, 200);
    })
    .openapi(createRoute({
        method: "post",
        summary: "Record a seen revision",
        description: "Records that a user opened a revision of a video. Opening an older one again keeps the newer one.",
        path: "/",
        request: {
            body: {
                content: {
                    "application/json": {
                        schema: z.object({
                            videoId: z.string().min(1),
                            revision: z.number().int().min(1),
                        }),
                    },
                },
            },
        },
        responses: {
            200: {
                description: "Recorded",
                content: {
                    "application/json": {
                        schema: z.object({ ok: z.boolean() }),
                    },
                },
            },
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
            400: errorResponse("Invalid request body"),
        },
    }), async (c) => {
        const db = c.get("db");
        const { videoId, revision } = c.req.valid("json");
        const userId = userIdOf(await authorizeVideo(c.req.raw, "team:use", videoId));

        const user = await db.user.findUnique({ where: { id: userId }, select: { id: true } });
        if (!user) {
            return c.json({ ok: true }, 200);
        }

        await db.userVideoReadStatus.upsert({
            where: { userId_videoId: { userId, videoId } },
            create: { userId, videoId, lastSeenRevision: revision },
            update: {},
        });

        // Only ever moves forward, so going back to an older revision keeps the newer one seen.
        await db.userVideoReadStatus.updateMany({
            where: { userId, videoId, OR: [{ lastSeenRevision: null }, { lastSeenRevision: { lt: revision } }] },
            data: { lastSeenRevision: revision },
        });

        return c.json({ ok: true }, 200);
    });
