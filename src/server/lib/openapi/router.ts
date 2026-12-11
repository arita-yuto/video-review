import { OpenAPIHono } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import { authorize, type AuthIdentity } from "@/server/lib/token";
import type { Role } from "@/lib/role";

export type RouterEnv = { Variables: { auth: AuthIdentity } };

// Every router answers a request-validation failure with the same { error } body that the
// declared error responses promise; without this hook zod-openapi returns the raw ZodError.
export const createRouter = (roles?: Role[]) => {
    const router = new OpenAPIHono<RouterEnv>({
        defaultHook: (result, c) => {
            if (!result.success) {
                const error = result.error.issues
                    .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
                    .join("; ");
                return c.json({ error }, 400);
            }
        },
    });

    // The widest access of every route under this router; a child route only narrows it with its own authorize().
    if (roles) {
        router.use("*", createMiddleware<RouterEnv>(async (c, next) => {
            c.set("auth", await authorize(c.req.raw, roles));
            await next();
        }));
    }

    return router;
};
