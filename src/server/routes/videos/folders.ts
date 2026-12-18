import { createRoute, z } from "@hono/zod-openapi";
import { createRouter } from "@/server/lib/openapi/router";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { authorize } from "@/server/lib/token";
import { removeRoleFolders, renameRoleFolders } from "@/server/lib/roles/role-definitions";
import { folderKeySchema, folderMoveWrites, subtreeFolders, subtreeWhere, keepFolders } from "@/server/lib/videos/folders";
import { assertGrantedSubtrees, grantedFolders } from "@/server/lib/videos/role-scope";
import { folderKeyPrefix, listFolderKeys } from "@/server/lib/videos/visible-videos";
import { isInFolder, MAX_FOLDER_KEY_LENGTH, trimTrailingSlashes } from "@/lib/folder-path";

export const foldersRouter = createRouter()
    .openapi(createRoute({
        method: "get",
        summary: "Get all folder keys",
        description: "Returns the folders the caller can see: the ones that hold a video and the empty ones.",
        path: "/",
        responses: {
            200: {
                description: "List of folder keys",
                content: {
                    "application/json": {
                        schema: z.array(z.string()),
                    },
                },
            },
            401: errorResponse("Unauthorized"),
            500: {
                description: "Internal Server Error",
            },
        },
    }), async (c) => {
        const db = c.get("db");

        try {
            return c.json(await listFolderKeys(db, grantedFolders(c.get("auth").roles, "videos:review")));
        } catch {
            return c.json({ error: "Failed to fetch folders" }, { status: 500 });
        }
    })
    .openapi(createRoute({
        method: "post",
        summary: "Make a folder",
        description: "Makes an empty folder, and the folders above it that are not there yet. It stays until it is deleted.",
        path: "/",
        request: {
            body: {
                required: true,
                content: { "application/json": { schema: z.object({ path: folderKeySchema }) } },
            },
        },
        responses: {
            201: {
                description: "The folder was made",
                content: { "application/json": { schema: z.object({ path: z.string() }) } },
            },
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
            409: errorResponse("The folder is already there"),
        },
    }), async (c) => {
        const db = c.get("db");
        const auth = await authorize(c.req.raw, "videos:manage");
        const { path } = c.req.valid("json");

        assertGrantedSubtrees(auth.roles, "videos:manage", [path]);

        const existing = await listFolderKeys(db, grantedFolders(auth.roles, "videos:review"));
        if (existing.some(key => isInFolder(key, path))) {
            return c.json({ error: "the folder is already there" }, 409);
        }

        await keepFolders(db, [path]);

        return c.json({ path }, 201);
    })
    .openapi(createRoute({
        method: "patch",
        summary: "Rename a folder",
        description: [
            "Moves the folder, the folders under it and every video in them to the new folder key.",
            "Uploads that still send the old folder key create new videos.",
        ].join(" "),
        path: "/",
        request: {
            body: {
                content: {
                    "application/json": {
                        schema: z.object({
                            // Both drop trailing slashes: "new/" would otherwise leave "new//scene01" below it.
                            from: z.string().trim().max(MAX_FOLDER_KEY_LENGTH).transform(trimTrailingSlashes).pipe(z.string().min(1)),
                            to: z.string().trim().max(MAX_FOLDER_KEY_LENGTH).transform(trimTrailingSlashes).pipe(z.string().min(1)),
                        }),
                    },
                },
            },
        },
        responses: {
            200: {
                description: "The folder was renamed",
                content: {
                    "application/json": {
                        schema: z.object({ moved: z.number() }),
                    },
                },
            },
            400: errorResponse("The new name is the same as the old one"),
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
            404: errorResponse("The folder does not exist"),
            409: errorResponse("A video with the same title is already in the new folder"),
        },
    }), async (c) => {
        const db = c.get("db");
        const auth = await authorize(c.req.raw, "videos:manage");
        const { from, to } = c.req.valid("json");

        assertGrantedSubtrees(auth.roles, "videos:manage", [from, to]);

        if (from === to) {
            return c.json({ error: "the new name is the same as the old one" }, 400);
        }

        const videos = await db.video.findMany({
            where: { OR: [{ folderKey: from }, { folderKey: { startsWith: folderKeyPrefix(from) } }] },
            select: { id: true, title: true, folderKey: true },
        });
        const folders = await subtreeFolders(db, [from]);
        if (videos.length === 0 && folders.length === 0) {
            return c.json({ error: "the folder does not exist" }, 404);
        }

        const moves = videos.map(v => ({ ...v, folderKey: to + v.folderKey.slice(from.length) }));

        // Uploads find their video by title and folder, so a moved video may not land on another's pair.
        const movedIds = moves.map(m => m.id);
        const taken = moves.length > 0 && await db.video.findFirst({
            where: {
                id: { notIn: movedIds },
                OR: moves.map(m => ({ title: m.title, folderKey: m.folderKey })),
            },
            select: { id: true },
        });
        if (taken) {
            return c.json({ error: "a video with the same title is already in the new folder" }, 409);
        }

        await db.$transaction([
            ...moves.map(m => db.video.update({
                where: { id: m.id },
                data: { folderKey: m.folderKey },
            })),
            ...folderMoveWrites(db, [{ from, to }], folders),
        ]);

        await renameRoleFolders([{ from, to }]);

        return c.json({ moved: moves.length }, 200);
    })
    .openapi(createRoute({
        method: "delete",
        summary: "Delete an empty folder",
        description: [
            "Deletes the folder and the folders under it, when none of them holds a video.",
            "Roles lose their access to the deleted folders, so a folder made later under the same name starts closed.",
        ].join(" "),
        path: "/",
        request: {
            body: {
                required: true,
                content: { "application/json": { schema: z.object({ path: folderKeySchema }) } },
            },
        },
        responses: {
            200: {
                description: "The folder was deleted",
                content: { "application/json": { schema: z.object({ deleted: z.number() }) } },
            },
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
            404: errorResponse("The folder does not exist"),
            409: errorResponse("The folder, or a folder under it, still holds a video"),
        },
    }), async (c) => {
        const db = c.get("db");
        const auth = await authorize(c.req.raw, "videos:manage");
        const { path } = c.req.valid("json");

        assertGrantedSubtrees(auth.roles, "videos:manage", [path]);

        // Deleted videos and unfinished uploads are not in the list, so they do not hold the folder.
        const held = await db.video.findFirst({
            where: { deleted: false, OR: [{ folderKey: path }, { folderKey: { startsWith: folderKeyPrefix(path) } }] },
            select: { id: true },
        });
        if (held) {
            return c.json({ error: "the folder still holds a video" }, 409);
        }

        const { count } = await db.folder.deleteMany({ where: subtreeWhere(path) });
        if (count === 0) {
            return c.json({ error: "the folder does not exist" }, 404);
        }

        await removeRoleFolders([path]);

        return c.json({ deleted: count }, 200);
    });
