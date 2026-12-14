import { createRoute, z } from "@hono/zod-openapi";
import { createRouter } from "@/server/lib/openapi/router";
import { loginUser, loginAsGuest } from "@/server/lib/login";
import { ServerError } from "@/server/lib/server-error";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { setAuthCookie } from "@/server/lib/set-auth-cookie";
import { createAuthSession } from "@/server/lib/login/auth-session";
import { isGuestAllowed } from "@/server/lib/integrations/general";
import { LOGIN_TYPES } from "@/lib/auth-types";
import { PERMISSIONS } from "@/lib/role";

const loginUserSchema = z.object({
    email: z.email(),
    password: z.string().min(1),
});

const loginGuestSchema = z.object({
    displayName: z.string().min(1),
});

const LoginResponseSchema = z.object({
    token: z.string(),
    id: z.string(),
    email: z.string().nullable().optional(),
    displayName: z.string(),
    permissions: z.array(z.enum(PERMISSIONS)),
    roles: z.array(z.object({ id: z.string(), name: z.string() })),
    provider: z.enum(LOGIN_TYPES),
});

export const loginRouter = createRouter()
    .openapi(createRoute({
        method: "post",
        summary: "Login as admin",
        description: "Logs in a user as an admin.",
        path: "/password",
        request: {
            body: {
                content: {
                    "application/json": {
                        schema: loginUserSchema,
                    },
                },
                required: true,
            },
        },
        responses: {
            200: {
                description: "login successful",
                content: {
                    "application/json": {
                        schema: LoginResponseSchema,
                    },
                },
            },
            400: errorResponse("Invalid parameters"),
            401: errorResponse("Unauthorized"),
            403: errorResponse("The account is disabled"),
            500: errorResponse("Login failed"),
        },
    }), async (c) => {
        try{
            const body = c.req.valid("json");
            const response = await loginUser({
                ...body,
                displayName: "",
            });
            await createAuthSession(c, response);
            setAuthCookie(c, response.token);
            return c.json(response, 200);
        } catch(e) {
            if (e instanceof ServerError) {
                return c.json({ error: e.message }, e.status as 400 | 401 | 403 | 500);
            } else {
                return c.json({ error: "failed to login" }, 500);
            }
        }
    })
    .openapi(createRoute({
        method: "post",
        summary: "Login as guest",
        description: "Logs in a user as a guest.",
        path: "/guest",
        request: {
            body: {
                content: {
                    "application/json": {
                        schema: loginGuestSchema,
                    },
                },
                required: true,
            },
        },
        responses: {
            200: {
                description: "login successful",
                content: {
                    "application/json": {
                        schema: LoginResponseSchema,
                    },
                },
            },
            400: errorResponse("Invalid parameters"),
            401: errorResponse("Unauthorized"),
            403: errorResponse("Guest login disabled"),
            500: errorResponse("Login failed"),
        },
    }), async (c) => {
        if (!await isGuestAllowed()) {
            return c.json({ error: "guest login is disabled" }, 403);
        }
        try{
            const body = c.req.valid("json");
            const response = await loginAsGuest({
                ...body,
                email: "",
                password: "",
            });
            await createAuthSession(c, response);
            setAuthCookie(c, response.token);
            return c.json(response, 200);
        } catch(e) {
            if (e instanceof ServerError) {
                return c.json({ error: e.message }, e.status as 400 | 401 | 500);
            } else {
                return c.json({ error: "failed to login" }, 500);
            }
        }
    });
