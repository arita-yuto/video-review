import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyTokenMock = vi.hoisted(() => vi.fn());
const findUniqueMock = vi.hoisted(() => vi.fn());
const VIEWER_ROLE = vi.hoisted(() => ({
    id: "role-viewer",
    name: "viewer",
    permissions: ["videos:review", "team:use"],
    allFolders: true,
    folders: [],
    exactFolders: [],
}));

vi.mock("@/server/lib/token", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/server/lib/token")>(),
    verifyOrRenewToken: verifyTokenMock,
}));
vi.mock("@/server/lib/db", () => ({
    prisma: {
        user: { findUnique: findUniqueMock, findMany: vi.fn(async () => []) },
        role: { findMany: vi.fn(async () => [VIEWER_ROLE]) },
    },
}));

import { api } from "@/server";
import { ServerError } from "@/server/lib/server-error";

describe("GET /auth/session", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        verifyTokenMock.mockResolvedValue({ id: "user-1", displayName: "Alice", roles: ["role-viewer"], provider: "oidc", iat: 1, exp: 2 });
        findUniqueMock.mockResolvedValue({ email: "alice@example.com" });
    });

    it("answers 401 without the cookie", async () => {
        const res = await api("/auth/session");

        expect(res.status).toBe(401);
        expect(verifyTokenMock).not.toHaveBeenCalled();
    });

    it("answers 401 for a cookie that does not verify", async () => {
        verifyTokenMock.mockRejectedValue(new ServerError("invalid token", 401));

        const res = await api("/auth/session", { headers: { cookie: "video_review_token=stale" } });

        expect(res.status).toBe(401);
    });

    it("hands the cookie's session over in the shape of a login response", async () => {
        const res = await api("/auth/session", { headers: { cookie: "video_review_token=jwt" } });

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
            id: "user-1",
            displayName: "Alice",
            permissions: ["videos:review", "team:use"],
            roles: [{ id: "role-viewer", name: "viewer" }],
            provider: "oidc",
            token: "jwt",
            email: "alice@example.com",
        });
    });
});
