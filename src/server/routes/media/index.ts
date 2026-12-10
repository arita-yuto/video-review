import { createRouter } from "@/server/lib/openapi/router";
import { resolverRouter } from "@/server/routes/media/resolver";
import { sizesRouter } from "@/server/routes/media/sizes";
import { localRouter } from "@/server/routes/media/local";
import { nextCloudRouter } from "@/server/routes/media/nextcloud";
import { downloadRouter } from "@/server/routes/media/download";

const signedInRouter = createRouter(["guest", "viewer", "admin"])
    .route("/resolver", resolverRouter)
    .route("/sizes", sizesRouter)
    .route("/download", downloadRouter);

// Mounted ahead of the gate: media elements send the login cookie, not a header.
export const mediaRouter = createRouter()
    .route("/local", localRouter)
    .route("/nextcloud", nextCloudRouter)
    .route("/", signedInRouter);
