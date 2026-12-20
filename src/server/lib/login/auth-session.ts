import "server-only";
import { hash, randomBytes } from "crypto";
import { Context } from "hono";
import { setCookie } from "hono/cookie";
import { parse } from "hono/utils/cookie";
import { prisma } from "@/server/lib/db";
import { isHttps } from "@/server/lib/set-auth-cookie";
import { matchesHash } from "@/server/lib/token";

export const SESSION_COOKIE = "video_review_session";

// Counted from the login and never extended.
export const SESSION_LIFETIME_SECONDS = 60 * 60 * 24 * 7;

export async function createAuthSession(c: Context, login: { id: string; provider: string; displayName: string }) {
    await prisma.authSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });

    const id = randomBytes(16).toString("hex");
    const secret = randomBytes(32).toString("base64url");

    // Only the hash is stored, so a copy of the table cannot be replayed as a cookie.
    await prisma.authSession.create({
        data: {
            id,
            secretHash: hash("sha256", secret),
            subjectId: login.id,
            provider: login.provider,
            displayName: login.displayName,
            expiresAt: new Date(Date.now() + SESSION_LIFETIME_SECONDS * 1000),
        },
    });

    setCookie(c, SESSION_COOKIE, `${id}.${secret}`, {
        httpOnly: true,
        sameSite: "Lax",
        secure: isHttps(c),
        path: "/",
        maxAge: SESSION_LIFETIME_SECONDS,
    });
}

export async function findPresentedSession(req: Request) {
    const sessionToken = parse(req.headers.get("cookie") ?? "", SESSION_COOKIE)[SESSION_COOKIE];
    if (!sessionToken) {
        return null;
    }

    const [id, secret] = sessionToken.split(".");
    if (!id || !secret) {
        return null;
    }

    const session = await prisma.authSession.findUnique({ where: { id } });
    if (!session || !matchesHash(secret, session.secretHash)) {
        return null;
    }

    if (session.expiresAt.getTime() <= Date.now()) {
        return null;
    }

    return session;
}

export async function revokeSession(sessionId: string) {
    await prisma.authSession.deleteMany({ where: { id: sessionId } });
}

export async function revokePresentedSession(req: Request) {
    const session = await findPresentedSession(req);
    if (session) {
        await revokeSession(session.id);
    }
}

export async function revokeSubjectSessions(subjectId: string, keepPresented?: Request) {
    const kept = keepPresented ? await findPresentedSession(keepPresented) : null;

    await prisma.authSession.deleteMany({
        where: { subjectId, ...(kept ? { id: { not: kept.id } } : {}) },
    });
}
