import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/lib/db";
import { roleOf, type AuthIdentity } from "@/server/lib/token";

export type Db = typeof prisma;

// The videos the caller may read; null when no video is hidden from them.
export function visibleVideos(auth: AuthIdentity): Prisma.VideoWhereInput | null {
    if (roleOf(auth) === "guest") {
        return { guestVisible: true };
    }

    return null;
}

export async function listFolderKeys(db: Db): Promise<string[]> {
    const keys = await db.video.findMany({
        select: { folderKey: true },
        distinct: ["folderKey"],
        orderBy: { folderKey: "asc" },
    });

    return keys.map((video) => video.folderKey);
}

// A client that adds the caller's visible videos to the where of a top-level read on a model in conditions.
export function scopedDb(auth: AuthIdentity): Db {
    const visible = visibleVideos(auth);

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
