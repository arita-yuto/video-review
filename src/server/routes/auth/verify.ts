import { verifyOrRenewToken } from "@/server/lib/token";
import { findRoles } from "@/server/lib/roles/find-roles";
import { roleAccess } from "@/server/lib/videos/role-scope";
import { PERMISSIONS } from "@/lib/role";
import { createRoute, z } from "@hono/zod-openapi";
import { createRouter } from "@/server/lib/openapi/router";
import { errorResponse } from "@/server/lib/openapi/error-response";

// The token carries more claims (iat, exp, ...); only these are read by the client.
const TokenClaimsSchema = z.object({
    id: z.string(),
    displayName: z.string(),
    permissions: z.array(z.enum(PERMISSIONS)),
    roles: z.array(z.object({ id: z.string(), name: z.string() })),
}).loose();
type TokenClaims = z.infer<typeof TokenClaimsSchema>;

export const verifyRouter = createRouter()
    .openapi(createRoute({
        method: "post",
        summary: "Verify token",
        description: "Verifies a JWT token.",
        path: "/",
        request: {
            body: {
                content: {
                    "application/json": {
                        schema: z.object({ token: z.string().min(1) }),
                    },
                },
            },
        },
        responses: {
            200: {
                description: "Token is valid",
                content: {
                    "application/json": {
                        schema: z.object({ valid: z.boolean(), decoded: TokenClaimsSchema }),
                    },
                },
            },
            400: errorResponse("Invalid parameters"),
            401: errorResponse("Unauthorized"),
            500: errorResponse("Failed to verify token"),
        },
    }), async (c) => {
        const { token } = c.req.valid("json");

        const decoded = await verifyOrRenewToken(c.req.raw, token);
        return c.json({ valid: true, decoded: { ...decoded as TokenClaims, ...roleAccess(await findRoles(decoded.roles)) } }, 200);
    });
