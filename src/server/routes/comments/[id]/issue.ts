import { createVideoCommentLink } from "@/lib/url";
import { authorizeComment } from "@/server/lib/videos/guest-access";
import { ServerError } from "@/server/lib/server-error";
import { issueTracker } from "@/server/lib/issue-tracker";
import { createRoute, z } from "@hono/zod-openapi";
import { createRouter } from "@/server/lib/openapi/router";
import { CommentResponseSchema, commentResponse } from "@/server/lib/videos/comment-response";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { broadcastComments } from "@/server/lib/video-stream";

// The public origin comes from the browser: the server may sit behind a proxy and not know it.
const IssueForm = z.object({
    baseURL: z.string().min(1),
    issueType: z.string().min(1),
    // Binary format must be spelled out: zod-openapi cannot map z.file() on its own.
    file: z.file().optional().openapi({ type: "string", format: "binary" }),
});

export const issueRouter = createRouter()
    .openapi(createRoute({
        method: "post",
        summary: "Create an issue from a comment",
        description: "Creates an issue in the configured tracker from the comment text and links it to the comment.",
        path: "/",
        request: {
            body: {
                content: {
                    "multipart/form-data": {
                        schema: IssueForm,
                    },
                },
            },
        },
        responses: {
            200: {
                description: "Issue created and linked; returns the updated comment",
                content: {
                    "application/json": {
                        schema: CommentResponseSchema,
                    },
                },
            },
            400: errorResponse("Invalid parameters"),
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
            404: errorResponse("Comment not found"),
            500: errorResponse("Issue tracker not configured or rejected the request"),
        },
    }), async (c) => {
        const db = c.get("db");
        const id = c.req.param("id") as string;
        await authorizeComment(c.req.raw, "team:use", id);

        const { baseURL, issueType, file } = c.req.valid("form");

        const comment = await db.videoComment.findUnique({ where: { id }, include: { video: { select: { title: true } } } });
        if (!comment) {
            return c.json({ error: "comment not found" }, 404);
        }

        // The issue is filed as the caller; the API token files it as the integration itself.
        const auth = c.get("auth");
        const reporter = auth.type === "jwt"
            ? await db.user.findUnique({ where: { id: auth.decoded.id }, select: { email: true } })
            : null;

        const tracker = await issueTracker();
        if (!tracker) {
            throw new ServerError("issue tracker is not configured", 500);
        }

        const issueKey = await tracker.createIssue({
            source: {
                comment: comment.comment,
                videoTitle: comment.video.title,
                time: comment.time,
                author: comment.userName,
                link: createVideoCommentLink(baseURL, comment.videoId, comment.id),
            },
            issueType,
            reporterEmail: reporter?.email ?? undefined,
            attachment: file,
        });

        const updated = await db.videoComment.update({
            where: { id },
            data: { issueId: issueKey, updatedAt: new Date() },
        });
        broadcastComments(updated.videoId);
        return c.json(await commentResponse(updated), 200);
    });
