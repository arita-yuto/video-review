import { createRoute } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import { prisma } from "@/server/lib/db";
import { roleOf } from "@/server/lib/token";
import { createRouter, type RouterEnv } from "@/server/lib/openapi/router";
import { externalLinksRouter } from "@/server/routes/comments/[id]/external-links";
import { issueRouter } from "@/server/routes/comments/[id]/issue";
import { drawingRouter } from "@/server/routes/comments/[id]/drawing";
import { transitionsRouter } from "@/server/routes/comments/[id]/transitions";
import { reactionsRouter } from "@/server/routes/comments/[id]/reactions";
import { CommentResponseSchema, commentResponse } from "@/server/lib/videos/comment-response";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { assertRoleCanSeeVideo, findComment } from "@/server/lib/videos/guest-access";

const router = createRouter();

// Every route under :id is about this comment's video, so a guest is held to its guestVisible flag here once.
// A missing comment passes through so the route answers its own 404.
router.use("*", createMiddleware<RouterEnv>(async (c, next) => {
    const role = roleOf(c.get("auth"));

    if (role === "guest") {
        const comment = await prisma.videoComment.findUnique({ where: { id: c.req.param("id") as string }, select: { videoId: true } });
        if (comment) {
            await assertRoleCanSeeVideo(comment.videoId, role);
        }
    }

    await next();
}));

export const byIdRouter = router
    .openapi(createRoute({
        method: "get",
        summary: "Get comment by ID",
        description: "Retrieves a comment by its ID.",
        path: "/",
        responses: {
            200: {
                description: "Comment retrieved successfully",
                content: {
                    "application/json": {
                        schema: CommentResponseSchema,
                    },
                },
            },
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
            404: errorResponse("Comment not found"),
            500: errorResponse("Failed to fetch comment"),
        },
    }), async (c) => {
        const comment = await findComment(c.req.param("id") as string);

        return c.json(await commentResponse(comment), 200);
    })
    .route("external-links", externalLinksRouter)
    .route("issue", issueRouter)
    .route("drawing", drawingRouter)
    .route("transitions", transitionsRouter)
    .route("reactions", reactionsRouter);
