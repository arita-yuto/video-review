import { createMiddleware } from "hono/factory";
import { createRouter, type RouterEnv } from "@/server/lib/openapi/router";
import { roleOf } from "@/server/lib/token";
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

const router = createRouter();

// Every route under :id is about this video, so a guest is held to its guestVisible flag here once.
router.use("*", createMiddleware<RouterEnv>(async (c, next) => {
    await assertRoleCanSeeVideo(c.req.param("id") as string, roleOf(c.get("auth")));
    await next();
}));

export const videoByIdRouter = router
    .route("/", getVideoRouter)
    .route("/", patchVideoRouter)
    .route("/", vcsRouter)
    .route("/latest", latestRouter)
    .route("/revisions", revisionsRouter)
    .route("/events", eventsRouter)
    .route("/metadata", metaDataRouter)
    .route("/stream", streamPingRouter)
    .route("/sync", syncRouter)
    .route("/issue-status", issueStatusRouter);
