import { createRouter } from "@/server/lib/openapi/router";
import { initRouter } from "@/server/routes/videos/upload/init";
import { finishRouter } from "@/server/routes/videos/upload/finish";

export const uploadRouter = createRouter()
    .route('/init', initRouter)
    .route('/finish', finishRouter);
