import "server-only";
import { prisma } from "@/server/lib/db";
import { ServerError } from "@/server/lib/server-error";
import type { Context } from "hono";
import { authorize, authorizeMedia, type AuthIdentity } from "@/server/lib/token";
import { visibleVideoIds, visibleVideos } from "@/server/lib/videos/visible-videos";
import type { VideoComment } from "@prisma/client";
import type { Permission } from "@/lib/role";

// Media is served by opaque storage key, so the visibility check first maps a key back to the videos that own it.
export async function videoIdsForStorageKey(key: string): Promise<string[]> {
    const segments = key.split("/");

    // Thumbnails are stored under "thumbnails/<videoId>/...".
    if (segments[0] === "thumbnails") {
        return segments[1] ? [segments[1]] : [];
    }

    // Revision variants append "_<width>p" before the extension; match against the stored base path.
    const base = key.replace(/_\d+p(\.[^./]+)$/, "$1");
    // Filmstrip sheets append "_strip_<n>.jpg" to the base path, whatever the source's extension was.
    const stripBase = key.match(/^(.*)_strip_\d+\.jpg$/)?.[1];
    const revisions = await prisma.videoRevision.findMany({
        where: stripBase ? { filePath: { startsWith: `${stripBase}.` } } : { filePath: { in: [base, key] } },
        select: { videoId: true },
        distinct: ["videoId"],
    });

    if (revisions.length > 0) {
        return revisions.map((revision) => revision.videoId);
    }

    // A drawing is stored per comment, so reach its video through the comment.
    const comments = await prisma.videoComment.findMany({
        where: { drawingPath: key },
        select: { videoId: true },
        distinct: ["videoId"],
    });

    return comments.map((comment) => comment.videoId);
}

export async function assertRoleCanSeeVideo(videoId: string, auth: AuthIdentity, permission: Permission = "videos:review"): Promise<void> {
    const visible = visibleVideos(auth, permission);

    if (!visible) {
        return;
    }

    const video = await prisma.video.findUnique({
        where: { id: videoId, AND: [visible] },
        select: { id: true },
    });
    if (!video) {
        throw new ServerError("forbidden", 403);
    }
}

export async function assertRoleCanSeeComment(commentId: string, auth: AuthIdentity): Promise<void> {
    if (!visibleVideos(auth, "videos:review")) {
        return;
    }

    const comment = await prisma.videoComment.findUnique({ where: { id: commentId }, select: { videoId: true } });

    // A missing comment passes so the route answers its own 404.
    if (comment) {
        await assertRoleCanSeeVideo(comment.videoId, auth);
    }
}

export async function assertRoleCanSeeStorageKey(key: string, auth: AuthIdentity): Promise<void> {
    // An avatar belongs to a person, not to a video, so a role's folders do not narrow it.
    if (key.startsWith("avatars/") && !auth.roles.some((role) => role.name === "guest")) {
        return;
    }

    if (!visibleVideos(auth, "videos:review")) {
        return;
    }

    const videoIds = await videoIdsForStorageKey(key);
    const visibleIds = await visibleVideoIds(auth, videoIds, "videos:review");

    if (visibleIds.size === 0) {
        throw new ServerError("forbidden", 403);
    }
}

// The permission gate and the videos the permission reaches in one call.
export async function authorizeVideo(req: Request, permission: Permission, videoId: string): Promise<AuthIdentity> {
    const auth = await authorize(req, permission);
    await assertRoleCanSeeVideo(videoId, auth, permission);
    return auth;
}

// Same for a route about one revision; a missing revision passes so the route answers its own 404.
export async function authorizeRevision(req: Request, permission: Permission, revisionId: string): Promise<AuthIdentity> {
    const auth = await authorize(req, permission);
    const revision = await prisma.videoRevision.findUnique({ where: { id: revisionId }, select: { videoId: true } });

    if (revision) {
        await assertRoleCanSeeVideo(revision.videoId, auth, permission);
    }

    return auth;
}

// Same for a route about one stored file; ".." is refused so the visibility check and the storage read agree on the key.
export async function authorizeStorageKey(req: Request, permission: Permission, key: string): Promise<void> {
    const auth = await authorize(req, permission);

    if (!key || key.split("/").some((segment) => segment.includes(".."))) {
        throw new ServerError("invalid path", 400);
    }

    await assertRoleCanSeeStorageKey(key, auth);
}

// authorizeVideo for a route the browser reaches without a bearer header (EventSource), so the login cookie counts.
export async function authorizeVideoMedia(c: Context, permission: Permission, videoId: string): Promise<AuthIdentity> {
    const auth = await authorizeMedia(c, permission);
    await assertRoleCanSeeVideo(videoId, auth, permission);
    return auth;
}

// Same for a route about one comment; a missing comment is a 404.
export async function authorizeComment(req: Request, permission: Permission, commentId: string): Promise<{ auth: AuthIdentity; comment: VideoComment }> {
    const auth = await authorize(req, permission);
    const comment = await findComment(commentId);
    await assertRoleCanSeeVideo(comment.videoId, auth, permission);
    return { auth, comment };
}

export async function findComment(commentId: string): Promise<VideoComment> {
    const comment = await prisma.videoComment.findUnique({ where: { id: commentId } });
    if (!comment) {
        throw new ServerError("comment not found", 404);
    }
    return comment;
}
