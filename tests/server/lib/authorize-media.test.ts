import { beforeEach, describe, expect, it, vi } from "vitest";
import { OpenAPIHono } from "@hono/zod-openapi";
import { createRouter } from "@/server/lib/openapi/router";
import { handleServerError } from "@/server/lib/server-error";
import type { Permission } from "@/lib/role";

const mocks = vi.hoisted(() => ({
    verify: vi.fn(),
    sign: vi.fn(),
    roles: [
        {
            id: "admin-id",
            name: "admin",
            permissions: ["videos:review", "team:use", "videos:manage", "comments:manage", "super:admin"],
            allFolders: true,
            folders: [],
            exactFolders: [],
        },
        { id: "guest-id", name: "guest", permissions: ["videos:review"], allFolders: false, folders: [], exactFolders: [] },
    ],
}));

vi.mock("jsonwebtoken", async (importOriginal) => {
    const actual = await importOriginal<{ default: typeof import("jsonwebtoken") }>();

    return { default: { ...actual.default, verify: mocks.verify, sign: mocks.sign } };
});

vi.mock("@/server/lib/db", () => ({
    prisma: {
        systemSecret: { findUnique: vi.fn().mockResolvedValue({ valueHash: "test-secret" }) },
        role: { findMany: vi.fn(async () => mocks.roles) },
    },
}));

import jwt from "jsonwebtoken";
import { authorizeMedia, AUTH_COOKIE } from "@/server/lib/token";

// Mounts authorizeMedia behind the real handleServerError so the 401/403 mapping is exercised.
function buildApp(permission: Permission) {
    const child = createRouter();
    child.get("/media", async (c) => {
        await authorizeMedia(c, permission);
        return c.text("ok", 200);
    });
    const app = new OpenAPIHono().basePath("/api").route("/v1", child);
    app.onError(handleServerError);
    return app;
}

describe("authorizeMedia", () => {
    beforeEach(() => {
        mocks.verify.mockReset();
    });

    it("accepts a valid cookie of an allowed role without a bearer header", async () => {
        mocks.verify.mockReturnValue({ id: "u1", roles: ["admin-id"] });
        // No Authorization header: a 200 proves the cookie path, not the bearer fallback.
        const res = await buildApp("videos:review").request("http://localhost/api/v1/media", {
            headers: { Cookie: `${AUTH_COOKIE}=good-token` },
        });
        expect(res.status).toBe(200);
    });

    it("rejects a cookie whose token fails verification with a 401", async () => {
        mocks.verify.mockImplementation(() => { throw new jwt.JsonWebTokenError("bad token"); });
        const res = await buildApp("videos:review").request("http://localhost/api/v1/media", {
            headers: { Cookie: `${AUTH_COOKIE}=broken` },
        });
        expect(res.status).toBe(401);
    });

    it("falls through to the bearer authorize when no cookie is present", async () => {
        mocks.verify.mockReturnValue({ id: "u1", roles: ["admin-id"] });
        const res = await buildApp("videos:review").request("http://localhost/api/v1/media", {
            headers: { Authorization: "Bearer good-token" },
        });
        expect(res.status).toBe(200);
    });

    it("rejects a cookie whose role is not allowed with a 403", async () => {
        mocks.verify.mockReturnValue({ id: "u1", roles: ["guest-id"] });
        const res = await buildApp("super:admin").request("http://localhost/api/v1/media", {
            headers: { Cookie: `${AUTH_COOKIE}=good-token` },
        });
        expect(res.status).toBe(403);
    });
});
