import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

const generalMock = vi.hoisted(() => ({
    isGuestAllowed: vi.fn(async () => true),
}));

vi.mock("@/server/lib/integrations/general", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/server/lib/integrations/general")>(),
    ...generalMock,
}));

import { api } from "@/server";
import { prisma } from "@/server/lib/db";
import { setUserRoles } from "@/server/lib/roles/user-roles";
import { getJwtSecret, verifyToken } from "@/server/lib/token";
import { builtInRoleId } from "@tests/mocks/authorize";

const PASSWORD = "renewal-pass-1";
const SESSION_COOKIE_NAME = "video_review_session";

const createdUserIds: string[] = [];
const guestIds: string[] = [];

type Claims = { id: string; displayName: string; roles: string[]; provider: string };
type Login = { claims: Claims; token: string; sessionCookie: string };

async function createUser(role: "admin" | "viewer") {
    const email = `renewal-${randomUUID()}@example.com`;

    const user = await prisma.user.create({
        data: {
            email,
            displayName: `Renewal ${role}`,
            roles: { connect: { name: role } },
            identities: {
                create: { provider: "password", providerUid: email, secretHash: await bcrypt.hash(PASSWORD, 10) },
            },
        },
    });
    createdUserIds.push(user.id);

    return { id: user.id, email };
}

async function readLogin(res: Response): Promise<Login> {
    expect(res.status).toBe(200);

    const body = await res.json() as Omit<Claims, "roles"> & { token: string; roles: { id: string }[] };
    const sessionCookie = res.headers.getSetCookie()
        .find((cookie) => cookie.startsWith(`${SESSION_COOKIE_NAME}=`))
        ?.split(";")[0];

    if (!sessionCookie) {
        throw new Error("the login did not set a session cookie");
    }

    return {
        claims: { id: body.id, displayName: body.displayName, roles: body.roles.map((role) => role.id), provider: body.provider },
        token: body.token,
        sessionCookie,
    };
}

async function loginWithPassword(email: string, password = PASSWORD) {
    return readLogin(await api("/auth/login/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
    }));
}

async function loginAsGuest() {
    const login = await readLogin(await api("/auth/login/guest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: "Renewal Guest" }),
    }));
    guestIds.push(login.claims.id);

    return login;
}

async function expiredToken(claims: Claims, secret?: string) {
    const now = Math.floor(Date.now() / 1000);

    return jwt.sign({ ...claims, iat: now - 3600, exp: now - 60 }, secret ?? await getJwtSecret());
}

function request(path: string, token: string, sessionCookie: string) {
    return api(path, {
        headers: { authorization: `Bearer ${token}`, cookie: sessionCookie },
    });
}

function sessionCount(subjectId: string) {
    return prisma.authSession.count({ where: { subjectId } });
}

describe("renewing an expired token with the session cookie", () => {
    beforeEach(() => {
        generalMock.isGuestAllowed.mockResolvedValue(true);
    });

    afterAll(async () => {
        await prisma.authSession.deleteMany({ where: { subjectId: { in: [...createdUserIds, ...guestIds] } } });
        await prisma.identity.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    });

    it("renews an expired token with the role the user has now, not the one it was signed with", async () => {
        const admin = await createUser("admin");
        const login = await loginWithPassword(admin.email);
        expect(login.claims.roles).toEqual([await builtInRoleId("admin")]);
        const expired = await expiredToken(login.claims);

        const viewerRoleId = await builtInRoleId("viewer");
        await setUserRoles(admin.id, [viewerRoleId]);

        const folders = await request("/videos/folders", expired, login.sessionCookie);

        expect(folders.status).toBe(200);
        const renewed = folders.headers.get("x-auth-token");
        expect(renewed).toBeTruthy();
        expect(await verifyToken(renewed!)).toMatchObject({ id: admin.id, roles: [viewerRoleId] });
        expect(folders.headers.getSetCookie().map((cookie) => cookie.split(";")[0])).toContain(`video_review_token=${renewed}`);
        expect(folders.headers.get("cache-control")).toBe("no-store");

        const roles = await request("/admin/roles", expired, login.sessionCookie);

        expect(roles.status).toBe(403);
    });

    it("refuses an expired token presented with another user's session", async () => {
        const userA = await createUser("viewer");
        const userB = await createUser("viewer");
        const loginA = await loginWithPassword(userA.email);
        const loginB = await loginWithPassword(userB.email);

        const res = await request("/videos/folders", await expiredToken(loginA.claims), loginB.sessionCookie);

        expect(res.status).toBe(401);
    });

    it("refuses an expired token that was not signed by this server, even with a live session", async () => {
        const user = await createUser("viewer");
        const login = await loginWithPassword(user.email);

        const res = await request("/videos/folders", await expiredToken(login.claims, "not-this-server's-secret"), login.sessionCookie);

        expect(res.status).toBe(401);
    });

    it("refuses a deactivated user and ends the session", async () => {
        const user = await createUser("viewer");
        const login = await loginWithPassword(user.email);
        expect(await sessionCount(user.id)).toBe(1);

        await prisma.user.update({ where: { id: user.id }, data: { active: false } });

        const res = await request("/videos/folders", await expiredToken(login.claims), login.sessionCookie);

        expect(res.status).toBe(401);
        expect(await sessionCount(user.id)).toBe(0);
    });

    it("refuses a session past its seven days", async () => {
        const user = await createUser("viewer");
        const login = await loginWithPassword(user.email);

        await prisma.authSession.updateMany({
            where: { subjectId: user.id },
            data: { expiresAt: new Date(Date.now() - 1000) },
        });

        const res = await request("/videos/folders", await expiredToken(login.claims), login.sessionCookie);

        expect(res.status).toBe(401);
    });

    it("logout ends the session, so the same cookies cannot renew again", async () => {
        const user = await createUser("viewer");
        const login = await loginWithPassword(user.email);
        const expired = await expiredToken(login.claims);
        expect((await request("/videos/folders", expired, login.sessionCookie)).status).toBe(200);

        const logout = await api("/auth/logout", { method: "POST", headers: { cookie: login.sessionCookie } });
        expect(logout.status).toBe(200);

        const res = await request("/videos/folders", expired, login.sessionCookie);

        expect(res.status).toBe(401);
    });

    it("a guest keeps the session while guest login is on and loses it once it is turned off", async () => {
        const login = await loginAsGuest();
        const expired = await expiredToken(login.claims);

        const allowed = await request("/videos/folders", expired, login.sessionCookie);

        expect(allowed.status).toBe(200);
        expect(await verifyToken(allowed.headers.get("x-auth-token")!)).toMatchObject({ id: login.claims.id, roles: [await builtInRoleId("guest")] });

        generalMock.isGuestAllowed.mockResolvedValue(false);

        const refused = await request("/videos/folders", expired, login.sessionCookie);

        expect(refused.status).toBe(401);
        expect(await sessionCount(login.claims.id)).toBe(0);
    });

    it("a password change signs out the user's other browsers and keeps this one", async () => {
        const user = await createUser("viewer");
        const browserA = await loginWithPassword(user.email);
        const browserB = await loginWithPassword(user.email);

        const change = await api("/user/update", {
            method: "PATCH",
            headers: {
                "content-type": "application/json",
                authorization: `Bearer ${browserA.token}`,
                cookie: browserA.sessionCookie,
            },
            body: JSON.stringify({ userId: user.id, pass: "renewal-pass-2", currentPass: PASSWORD }),
        });
        expect(change.status).toBe(200);

        const otherBrowser = await request("/videos/folders", await expiredToken(browserB.claims), browserB.sessionCookie);
        const thisBrowser = await request("/videos/folders", await expiredToken(browserA.claims), browserA.sessionCookie);

        expect(otherBrowser.status).toBe(401);
        expect(thisBrowser.status).toBe(200);
    });
});
