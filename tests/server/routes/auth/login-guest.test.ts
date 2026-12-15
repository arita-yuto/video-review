import { beforeEach, describe, expect, it, vi } from "vitest";

// The guest route is a security lever: with the flag off it must refuse before
// ever reaching the login helper. The General setting and the login helpers are mocked.
const generalMock = vi.hoisted(() => ({
    isGuestAllowed: vi.fn(async () => true),
}));

const loginMock = vi.hoisted(() => ({
    loginUser: vi.fn(),
    loginAsGuest: vi.fn(),
}));

vi.mock("@/server/lib/integrations/general", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/server/lib/integrations/general")>(),
    ...generalMock,
}));
vi.mock("@/server/lib/login", () => loginMock);
vi.mock("@/server/lib/token", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/server/lib/token")>(),
    AUTH_COOKIE: "auth",
}));
vi.mock("@/server/lib/login/auth-session", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/server/lib/login/auth-session")>(),
    createAuthSession: vi.fn(),
}));

import { api } from "@/server";

function guestRequest(displayName = "Guest User") {
    return api("/auth/login/guest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName }),
    });
}

describe("POST /auth/login/guest", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        generalMock.isGuestAllowed.mockResolvedValue(true);
        loginMock.loginAsGuest.mockResolvedValue({
            token: "guest-token",
            permissions: ["videos:review"],
            roles: [{ id: "role-guest", name: "guest" }],
            displayName: "Guest User",
            id: "guest-id",
        });
    });

    it("returns 403 and never logs in when guest login is disabled", async () => {
        generalMock.isGuestAllowed.mockResolvedValue(false);

        const res = await guestRequest();

        expect(res.status).toBe(403);
        expect(loginMock.loginAsGuest).not.toHaveBeenCalled();
    });

    it("logs in the guest when the flag is enabled", async () => {
        const res = await guestRequest();

        expect(res.status).toBe(200);
        await expect(res.json()).resolves.toMatchObject({ token: "guest-token", permissions: ["videos:review"] });
        expect(loginMock.loginAsGuest).toHaveBeenCalledTimes(1);
    });
});
