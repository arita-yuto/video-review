import { hasPermission, Permission, Role } from "@/lib/role";
import jwt, { JwtPayload } from "jsonwebtoken";
import { prisma } from "@/server/lib/db";
import { ServerError } from "@/server/lib/server-error";
import { env } from "@/server/lib/env";
import "server-only"
import { hash, randomBytes, timingSafeEqual } from "crypto";
import { Context } from "hono";
import { getCookie } from "hono/cookie";
import { findPresentedSession, revokeSession } from "@/server/lib/login/auth-session";
import { isGuestAllowed } from "@/server/lib/integrations/general";

export const AUTH_COOKIE = "video_review_token";

export const ACCESS_TOKEN_LIFETIME_SECONDS = 60 * 15;

// Response header that carries a JWT renewed while answering the request.
export const RENEWED_TOKEN_HEADER = "x-auth-token";

type SecretKey = {
    dbKey: string;
    envKey: string | undefined;
};

export const Secrets = {
    JWT: { dbKey: "JWT_SECRET", envKey: env.JWT_SECRET_deprecated },
    // The DB stores only the hash, so the env token is hashed too and callers always compare hashes.
    API: { dbKey: "API_TOKEN", envKey: env.VIDEO_REVIEW_API_TOKEN && hash("sha256", env.VIDEO_REVIEW_API_TOKEN) },
} as const;

const cache = new Map<string, string>();


async function loadFromDb(name: string) {
    const token = await prisma.systemSecret.findUnique({
        where: { key: name },
    });
    return token?.valueHash;
}

export async function getSecret({ dbKey, envKey }: SecretKey): Promise<string | undefined> {
    const cached = cache.get(dbKey);
    if (cached) return cached;

    const fromDb = await loadFromDb(dbKey);
    if (fromDb) {
        cache.set(dbKey, fromDb);
        return fromDb;
    }

    const fromEnv = envKey;
    if (!fromEnv) {
        return undefined;
    }

    cache.set(dbKey, fromEnv);
    return fromEnv;
}

// Call after writing a SystemSecret row; otherwise this process keeps serving the old
// value until restart, and a rotated API token would never actually be revoked.
export function invalidateSecret({ dbKey }: SecretKey) {
    cache.delete(dbKey);
}

export async function getJwtSecret(): Promise<string> {
    const existing = await getSecret(Secrets.JWT);
    if (existing) {
        return existing;
    }

    await prisma.systemSecret.createMany({
        data: [{ key: Secrets.JWT.dbKey, valueHash: hash("sha256", randomBytes(64).toString("hex")) }],
        skipDuplicates: true,
    });

    // Read back instead of returning the new value: another process may have inserted first.
    const created = await getSecret(Secrets.JWT);
    if (!created) {
        throw new ServerError("jwt configuration is missing", 500);
    }

    return created;
}

export const getApiSecretHash = () => getSecret(Secrets.API);

export async function isInitialized() {
    return await prisma.user.count() > 0;
}

export async function verifyToken(token: string): Promise<JwtPayload> {
    const decoded = jwt.verify(token, await getJwtSecret());
    if (typeof decoded === "string") {
        throw new ServerError("invalid token payload", 401);
    }

    return decoded;
}

export async function signToken(payload: Record<string, any>): Promise<string> {
    return jwt.sign(payload, await getJwtSecret(), { expiresIn: ACCESS_TOKEN_LIFETIME_SECONDS });
}

// authorize() only sees the Request, so a renewed token waits here for the middleware that writes the response.
const renewedTokens = new WeakMap<Request, string>();

export const renewedTokenOf = (req: Request) => renewedTokens.get(req);

export async function verifyOrRenewToken(req: Request, token: string): Promise<JwtPayload> {
    try {
        return await verifyToken(token);
    } catch (e) {
        // Only jsonwebtoken's own rejection means a bad token; a signing secret that fails to load stays a server fault.
        if (!(e instanceof jwt.JsonWebTokenError)) {
            throw e;
        }
        if (!(e instanceof jwt.TokenExpiredError)) {
            throw new ServerError("invalid token", 401);
        }
    }

    const expired = jwt.verify(token, await getJwtSecret(), { ignoreExpiration: true });
    if (typeof expired === "string") {
        throw new ServerError("invalid token payload", 401);
    }

    // A route under a gated router calls authorize() again for the same Request.
    const alreadyRenewed = renewedTokens.get(req);
    if (alreadyRenewed) {
        const renewed = await verifyToken(alreadyRenewed);
        if (renewed.id !== expired.id) {
            throw new ServerError("invalid token", 401);
        }

        return renewed;
    }

    // Renewal also needs the expired JWT of the session's subject, so the session cookie is not a credential by itself.
    const session = await findPresentedSession(req);
    if (!session || session.subjectId !== expired.id) {
        throw new ServerError("invalid token", 401);
    }

    const claims = await currentClaims(session);
    if (!claims) {
        await revokeSession(session.id);
        throw new ServerError("invalid token", 401);
    }

    const renewedToken = await signToken(claims);
    renewedTokens.set(req, renewedToken);
    return verifyToken(renewedToken);
}

// What a login of this subject would sign now, or null when the subject may no longer sign in.
async function currentClaims(session: { subjectId: string; provider: string; displayName: string }) {
    if (session.provider === "guest") {
        if (!await isGuestAllowed()) {
            return null;
        }

        return { id: session.subjectId, displayName: session.displayName, role: "guest", provider: session.provider };
    }

    const user = await prisma.user.findUnique({ where: { id: session.subjectId } });
    if (!user || !user.active) {
        return null;
    }

    return { id: user.id, displayName: user.displayName, role: user.role, provider: session.provider };
}

export function matchesHash(token: string, storedHash: string) {
    const sent = Buffer.from(hash("sha256", token));
    const stored = Buffer.from(storedHash);
    return sent.length === stored.length && timingSafeEqual(sent, stored);
}

export async function authorize(req: Request, permission: Permission) {
    const apiToken = req.headers.get("x-api-token");

    if (apiToken) {
        const storedHash = await getApiSecretHash();
        if (!storedHash) {
            throw new ServerError("api token configuration is missing", 500);
        }
        if (!matchesHash(apiToken, storedHash)) {
            throw new ServerError("invalid api token", 401);
        }

        return { type: "api-token" as const, role: "admin" as const };
    }

    const authHeader = req.headers.get("authorization");
    if (!authHeader) {
        throw new ServerError("missing authorization header", 401);
    }
    const [scheme, token] = authHeader.split(" ");
    if (scheme !== "Bearer" || !token) {
        throw new ServerError("invalid authorization format", 401);
    }

    const decoded = await verifyOrRenewToken(req, token);
    if (!hasPermission(decoded.role, permission)) {
        throw new ServerError("forbidden", 403);
    }
    return { type: "jwt" as const, decoded };
}

export type AuthIdentity = Awaited<ReturnType<typeof authorize>>;

// The static API token always acts as admin; a JWT carries its own role.
export function roleOf(auth: AuthIdentity): Role {
    return auth.type === "api-token" ? auth.role : auth.decoded.role;
}

// The API token has no person behind it.
export function userIdOrNull(auth: AuthIdentity): string | null {
    return auth.type === "jwt" ? auth.decoded.id : null;
}

// For per-person data, which the API token cannot own.
export function userIdOf(auth: AuthIdentity): string {
    const userId = userIdOrNull(auth);
    if (userId === null) {
        throw new ServerError("forbidden", 403);
    }
    return userId;
}

// Browser <video>/<img> can't send a bearer header, so media also accepts the JWT
// from an httpOnly cookie; every other route stays bearer-only.
export async function authorizeMedia(c: Context, permission: Permission): Promise<AuthIdentity> {
    const cookieToken = getCookie(c, AUTH_COOKIE);
    if (cookieToken) {
        const decoded = await verifyOrRenewToken(c.req.raw, cookieToken);
        if (!hasPermission(decoded.role, permission)) {
            throw new ServerError("forbidden", 403);
        }
        return { type: "jwt" as const, decoded };
    }
    return authorize(c.req.raw, permission);
}
