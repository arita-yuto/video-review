import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/lib/token", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/server/lib/token")>(),
    verifyOrRenewToken: vi.fn(),
}));

import { api } from "@/server";
import { verifyOrRenewToken } from "@/server/lib/token";
import { builtInRoleId } from "@tests/mocks/authorize";

describe("verifyRouter", () => {
    it("returns 200 when token is valid", async () => {
        const adminRoleId = await builtInRoleId("admin");
        vi.mocked(verifyOrRenewToken).mockResolvedValueOnce({
            userId: "test-user-id",
            roles: [adminRoleId],
        } as any);

        const res = await api("/auth/verify", {
            method: "POST",
            headers: {
                "content-type": "application/json",
            },
            body: JSON.stringify({ token: "valid-token" }),
        });

        expect(res.status).toBe(200);
        await expect(res.json()).resolves.toEqual({
            valid: true,
            decoded: {
                userId: "test-user-id",
                permissions: ["videos:review", "team:use", "videos:manage", "comments:manage", "super:admin"],
                roles: [{ id: adminRoleId, name: "admin" }],
            },
        });
    });

    it("returns 400 when token is missing", async () => {
        const res = await api("/auth/verify", {
            method: "POST",
            headers: {
                "content-type": "application/json",
            },
            body: JSON.stringify({}),
        });

        expect(res.status).toBe(400);
        await expect(res.json()).resolves.toEqual({ error: expect.stringContaining("token") });
    });
});
