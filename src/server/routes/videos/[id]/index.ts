import { createMiddleware } from "hono/factory";
import { createRouter, type RouterEnv } from "@/server/lib/openapi/router";
import { assertRoleCanSeeVideo } from "@/server/lib/videos/guest-access";
import { getVideoRouter } from "@/server/routes/videos/[id]/get-video";
import { latestRouter } from "@/server/routes/videos/[id]/latest";
import { revisionsRouter } from "@/server/routes/videos/[id]/revisions";
import { metaDataRouter } from "@/server/routes/videos/[id]/metadata";
import { eventsRouter } from "@/server/routes/videos/[id]/events";
import { vcsRouter } from "@/server/routes/videos/[id]/vcs";
import { patchVideoRouter } from "@/server/routes/videos/[id]/patch";
import { streamPingRouter } from "@/server/routes/videos/[id]/stream";
import { syncRouter } from "@/server/routes/videos/[id]/sync";
import { issueStatusRouter } from "@/server/routes/videos/[id]/issue-status";

// The metadata routes take a revision id as :id and check it themselves, so they are mounted ahead of the video check.
const router = createRouter().route("/metadata", metaDataRouter);

// Every route mounted below is about this video, so the caller is held to the videos they may read here once.
router.use("*", createMiddleware<RouterEnv>(async (c, next) => {
    await assertRoleCanSeeVideo(c.req.param("id") as string, c.get("auth"));
    await next();
}));

export const videoByIdRouter = router
    .route("/", getVideoRouter)
    .route("/", patchVideoRouter)
    .route("/", vcsRouter)
    .route("/latest", latestRouter)
    .route("/revisions", revisionsRouter)
    .route("/events", eventsRouter)
    .route("/stream", streamPingRouter)
    .route("/sync", syncRouter)
    .route("/issue-status", issueStatusRouter);
