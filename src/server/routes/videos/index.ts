import { createRouter } from "@/server/lib/openapi/router";
import { uploadRouter } from "@/server/routes/videos/upload";
import { tusRouter } from "@/server/routes/videos/upload/tus";
import { foldersRouter } from "@/server/routes/videos/folders";
import { moveRouter } from "@/server/routes/videos/move";
import { listRouter } from "@/server/routes/videos/list";
import { videoByIdRouter } from "@/server/routes/videos/[id]";
import { streamRouter } from "@/server/routes/videos/[id]/stream";

const signedInRouter = createRouter(["guest", "viewer", "admin"])
    .route('/', listRouter)
    .route('/upload', uploadRouter)
    .route('/folders', foldersRouter)
    .route('/move', moveRouter)
    .route("/:id", videoByIdRouter);

// Mounted ahead of the gate: these check the caller themselves (login cookie, tus server hooks).
export const videosRouter = createRouter()
    .route("/:id/stream", streamRouter)
    .route("/upload/tus", tusRouter)
    .route("/", signedInRouter);
