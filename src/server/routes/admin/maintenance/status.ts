import { createRoute, z } from "@hono/zod-openapi";
import { prisma } from "@/server/lib/db";
import { createRouter } from "@/server/lib/openapi/router";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { ServerError } from "@/server/lib/server-error";
import { getSecret, isInitialized, Secrets } from "@/server/lib/token";

export const statusRouter = createRouter()
    .openapi(createRoute({
        method: "get",
        summary: "check status",
        path: "/status",
        responses: {
            200: {
                description: "check initialized",
                content: {
                    "application/json": {
                        schema: z.object({
                            hasAdmin: z.boolean(),
                            hasJwt: z.boolean(),
                            initialized: z.boolean(),
                        }),
                    },
                },
            },
            500: errorResponse("Unknown error"),
        },
    }), async (c) => {
        try {
            const hasAdmin = await prisma.user.count({ where: { role: "admin" } }) > 0;
            const hasJwt = await getSecret(Secrets.JWT) !== undefined;
            return c.json({
                hasAdmin,
                hasJwt,
                initialized: await isInitialized(),
            }, 200);
        } catch (e) {
            return c.json({ error: e instanceof ServerError ? e.message : "unknown error" }, 500);
        }
    });
