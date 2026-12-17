import "server-only";
import { z } from "@hono/zod-openapi";
import type { Prisma } from "@prisma/client";
import { isInFolder, MAX_FOLDER_KEY_LENGTH } from "@/lib/folder-path";
import { folderKeyPrefix, type Db } from "@/server/lib/videos/visible-videos";

type FolderDb = Pick<Db, "folder">;

// Drops empty segments and the spaces around them, so "/a//b/" and "a / b" both mean "a/b".
export const folderKeySchema = z.string().max(MAX_FOLDER_KEY_LENGTH)
    .transform(s => s.split("/").map(part => part.trim()).filter(Boolean).join("/"))
    .pipe(z.string().min(1));

export const subtreeWhere = (folder: string): Prisma.FolderWhereInput => ({
    OR: [{ path: folder }, { path: { startsWith: folderKeyPrefix(folder) } }],
});

// "a/b/c" gives "a", "a/b" and "a/b/c". A key written by hand may hold empty segments; no folder ends in one.
function withAncestors(path: string): string[] {
    const parts = path.split("/");

    return parts.flatMap((part, partIndex) => part ? [parts.slice(0, partIndex + 1).join("/")] : []);
}

// Makes the folders, and the folders above them, that are not there yet, so a folder outlives its videos.
export function keepFolders(db: FolderDb, paths: string[]) {
    const pathsWithAncestors = [...new Set(paths.flatMap(withAncestors))];

    return db.folder.createMany({ data: pathsWithAncestors.map(path => ({ path })), skipDuplicates: true });
}

export async function subtreeFolders(db: FolderDb, folders: string[]): Promise<string[]> {
    if (folders.length === 0) {
        return [];
    }

    const rows = await db.folder.findMany({ where: { OR: folders.map(subtreeWhere) }, select: { path: true } });

    return rows.map(row => row.path);
}

// The writes that move the Folder rows `paths` from each `from` to its `to`.
export function folderMoveWrites(db: FolderDb, moves: { from: string; to: string }[], paths: string[]) {
    const moved = paths.map((path) => {
        const move = moves.find(candidate => isInFolder(path, candidate.from));

        return move ? move.to + path.slice(move.from.length) : path;
    });

    return [
        db.folder.deleteMany({ where: { path: { in: paths } } }),
        // The destination is a folder afterwards even when only videos, and no folder of its own, marked the source.
        keepFolders(db, [...moved, ...moves.map(move => move.to)]),
    ];
}
