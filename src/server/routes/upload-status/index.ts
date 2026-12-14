import { createRoute, z } from "@hono/zod-openapi";
import { createRouter } from "@/server/lib/openapi/router";
import { VideoReviewStorage } from "@/server/lib/storage";
import { getSession } from "@/server/lib/upload-session";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { assertGrantedInFolders } from "@/server/lib/videos/role-scope";

export const uploadStatusRouter = createRouter("videos:manage")
    .openapi(createRoute({
        method: "get",
        summary: "Get upload status",
        description: "Returns the upload status of a video.",
        path: "/",
        request: { query: z.object({ session_id: z.string().min(1) }) },
        responses: {
            200: {
                description: "Upload in progress, uploaded, or completed",
                content: {
                    "application/json": {
                        schema: z.union([
                            z.object({
                                status: z.enum(["progress", "uploaded"]),
                                nextRev: z.number().int(),
                                title: z.string(),
                                folderKey: z.string(),
                            }),
                            z.object({
                                status: z.literal("completed"),
                                revisionId: z.string(),
                                videoId: z.string(),
                                revision: z.number().int(),
                            }),
                        ]),
                    },
                },
            },
            400: errorResponse("Missing session_id"),
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
            404: {
                description: "Session not found",
                content: {
                    "application/json": {
                        schema: z.object({ status: z.literal("not_found") }),
                    },
                },
            },
            500: errorResponse("Auth configuration is missing"),
        },
    }), async (c) => {
        const db = c.get("db");
        const { roles } = c.get("auth");
        const { session_id } = c.req.valid("query");

        const session = await getSession(session_id);
        if (session) {
            assertGrantedInFolders(roles, "videos:manage", [session.folderKey]);

            // Local storage moves the file to its final key only once the transfer is complete.
            const hasObject = await VideoReviewStorage.hasObject(session.storageKey);
            const status = hasObject ? ("uploaded" as const) : ("progress" as const);
            return c.json({
                status: status,
                nextRev: session.nextRev,
                title: session.title,
                folderKey: session.folderKey,
            }, 200);
        }

        const revision = await db.videoRevision.findFirst({
            where: { id: session_id },
        });

        if (revision) {
            return c.json({
                status: "completed" as const,
                revisionId: revision.id,
                videoId: revision.videoId,
                revision: revision.revision,
            }, 200);
        }

        return c.json({ status: "not_found" as const }, 404);
    });
