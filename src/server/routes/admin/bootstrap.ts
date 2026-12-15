import { createRoute, z } from "@hono/zod-openapi";
import bcrypt from "bcrypt";
import { prisma } from "@/server/lib/db";
import { createRouter } from "@/server/lib/openapi/router";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { isInitialized } from "@/server/lib/token";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-types";

const CreateAdminBody = z.object({
    email: z.string().optional(),
    pass: z.string().min(MIN_PASSWORD_LENGTH).optional(),
});

export const bootstrapRouter = createRouter()
    .openapi(createRoute({
        method: "post",
        summary: "boostrap",
        path: "/bootstrap",
        request: {
            body: {
                content: {
                    "application/json": {
                        schema: CreateAdminBody,
                    },
                },
            },
        },
        responses: {
            200: {
                description: "admin user created successfully",
                content: {
                    "application/json": {
                        schema: z.object({ success: z.boolean() }),
                    },
                },
            },
            400: errorResponse("Invalid parameters"),
            410: errorResponse("A user already exists"),
        },
    }), async (c) => {
        const body = c.req.valid("json");
        const {
            email,
            pass,
        } = body;

        if (await isInitialized()) {
            return c.json({ error: "Already initialized" }, 410);
        }

        if (!email || !pass) {
            return c.json({ error: "email, pass, role are required" }, 400);
        }

        await prisma.user.create({
            data: {
                email,
                displayName: "admin",
                roles: { connect: { name: "admin" } },
                identities: {
                    create: {
                        provider: "password",
                        providerUid: email,
                        secretHash: await bcrypt.hash(pass, 10),
                    },
                },
            },
        });
        return c.json({ success: true }, 200);
    });
