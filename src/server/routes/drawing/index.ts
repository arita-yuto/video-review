import { createRouter } from "@/server/lib/openapi/router";
import { uploadRouter } from "@/server/routes/drawing/upload";

export const drawingRouter = createRouter(["guest", "viewer", "admin"])
    .route('/upload', uploadRouter);
