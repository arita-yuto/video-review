import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/lib/db";
import type { AuthIdentity } from "@/server/lib/token";
import { grantedFolders, type GrantedFolders } from "@/server/lib/videos/role-scope";
import type { Permission } from "@/lib/role";

export type Db = typeof prisma;

// startsWith is a LIKE pattern, so the wildcards in a folder key are escaped.
export const folderKeyPrefix = (folder: string) => `${folder.replace(/[\\%_]/g, "\\$&")}/`;

// The videos the permission reaches for the caller; null when it reaches every video.
export function visibleVideos(auth: AuthIdentity, permission: Permission): Prisma.VideoWhereInput | null {
    const granted = grantedFolders(auth.roles, permission);

    if (granted === null) {
        return null;
    }

    const reached: Prisma.VideoWhereInput[] = [
        { folderKey: { in: [...granted.folders, ...granted.exactFolders] } },
        ...granted.folders.map((folder) => ({ folderKey: { startsWith: folderKeyPrefix(folder) } })),
    ];

    // The built-in guest role names no folder: it reaches the videos marked guestVisible.
    if (permission === "videos:review" && auth.roles.some((role) => role.name === "guest")) {
        reached.push({ guestVisible: true });
    }

    return { OR: reached };
}

// The ids among videoIds the permission reaches, for a model with no relation to Video.
export async function visibleVideoIds(auth: AuthIdentity, videoIds: string[], permission: Permission): Promise<Set<string>> {
    const visible = visibleVideos(auth, permission);

    if (!visible) {
        return new Set(videoIds);
    }

    const videos = await prisma.video.findMany({
        where: { id: { in: videoIds }, AND: [visible] },
        select: { id: true },
    });

    return new Set(videos.map((video) => video.id));
}

// A folder is a Folder row or the folder of a video that is not deleted.
// `db` scopes the videos to the caller; `granted` does the same for the Folder rows, which hold no video to scope by.
export async function listFolderKeys(db: Db, granted: GrantedFolders | null): Promise<string[]> {
    const videos = await db.video.findMany({
        where: { deleted: false },
        select: { folderKey: true },
        distinct: ["folderKey"],
    });

    const folders = await db.folder.findMany({
        where: granted === null ? {} : {
            OR: [
                { path: { in: [...granted.folders, ...granted.exactFolders] } },
                ...granted.folders.map((folder) => ({ path: { startsWith: folderKeyPrefix(folder) } })),
            ],
        },
        select: { path: true },
    });

    return [...new Set([...videos.map((video) => video.folderKey), ...folders.map((folder) => folder.path)])].sort();
}

// A client that adds the caller's visible videos to the where of a top-level read on a model in conditions.
export function scopedDb(auth: AuthIdentity, permission: Permission): Db {
    const visible = visibleVideos(auth, permission);

    if (!visible) {
        return prisma;
    }

    const reads = new Set(["findMany", "findFirst", "findFirstOrThrow", "findUnique", "findUniqueOrThrow", "count", "aggregate", "groupBy"]);
    const conditions: { [Model in Prisma.ModelName]?: Prisma.TypeMap["model"][Model]["operations"]["findMany"]["args"]["where"] } = {
        Video: visible,
        VideoRevision: { video: visible },
        VideoComment: { video: visible },
        VideoCommentReaction: { comment: { video: visible } },
        VideoEvent: { videoRevision: { video: visible } },
        VideoProcessingJob: { videoRevision: { video: visible } },
        VideoProcessingStep: { job: { videoRevision: { video: visible } } },
        VCSRevisionLink: { videoRevision: { video: visible } },
    };

    return prisma.$extends({
        query: {
            $allModels: {
                async $allOperations({ model, operation, args, query }) {
                    const condition = conditions[model];

                    if (!condition || !reads.has(operation)) {
                        return query(args);
                    }

                    // AND keeps the caller's where at the top, so a findUnique still names its unique fields.
                    const where: { AND?: unknown } = "where" in args && args.where ? args.where : {};

                    return query({ ...args, where: { ...where, AND: [where.AND ?? [], condition].flat() } });
                },
            },
        },
    });
}
