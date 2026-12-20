import { createRoute } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import { createRouter, type RouterEnv } from "@/server/lib/openapi/router";
import { externalLinksRouter } from "@/server/routes/comments/[id]/external-links";
import { issueRouter } from "@/server/routes/comments/[id]/issue";
import { drawingRouter } from "@/server/routes/comments/[id]/drawing";
import { transitionsRouter } from "@/server/routes/comments/[id]/transitions";
import { reactionsRouter } from "@/server/routes/comments/[id]/reactions";
import { CommentResponseSchema, commentResponse } from "@/server/lib/videos/comment-response";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { assertRoleCanSeeComment, findComment } from "@/server/lib/videos/guest-access";

const router = createRouter();

// Every route under :id is about this comment's video, so the caller is held to the videos they may read here once.
router.use("*", createMiddleware<RouterEnv>(async (c, next) => {
    await assertRoleCanSeeComment(c.req.param("id") as string, c.get("auth"));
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
