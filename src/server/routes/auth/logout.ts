import { createRoute, z } from "@hono/zod-openapi";
import { deleteCookie } from "hono/cookie";
import { createRouter } from "@/server/lib/openapi/router";
import { AUTH_COOKIE } from "@/server/lib/token";
import { revokePresentedSession, SESSION_COOKIE } from "@/server/lib/login/auth-session";

export const logoutRouter = createRouter()
    .openapi(createRoute({
        method: "post",
        summary: "Logout",
        description: "Ends the session and clears the auth cookies.",
        path: "/",
        responses: {
            200: {
                description: "Logout successful",
                content: {
                    "application/json": {
                        schema: z.object({ ok: z.boolean() }),
                    },
                },
            },
        },
    }), async (c) => {
        await revokePresentedSession(c.req.raw);
        deleteCookie(c, AUTH_COOKIE, { path: "/" });
        deleteCookie(c, SESSION_COOKIE, { path: "/" });
        return c.json({ ok: true }, 200);
    });
