import { createRoute, z } from "@hono/zod-openapi";
import { createRouter } from "@/server/lib/openapi/router";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { authorize } from "@/server/lib/token";
import { renameRoleFolders } from "@/server/lib/roles/role-definitions";
import { assertGrantedSubtrees } from "@/server/lib/videos/role-scope";
import { folderKeyPrefix, listFolderKeys } from "@/server/lib/videos/visible-videos";
import { MAX_FOLDER_KEY_LENGTH, trimTrailingSlashes } from "@/lib/folder-path";

export const foldersRouter = createRouter()
    .openapi(createRoute({
        method: "get",
        summary: "Get all folder keys",
        description: "Returns a list of all unique folder keys from the database.",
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
            return c.json(await listFolderKeys(db));
        } catch {
            return c.json({ error: "Failed to fetch folders" }, { status: 500 });
        }
    })
    .openapi(createRoute({
        method: "patch",
        summary: "Rename a folder",
        description: [
            "Moves every video in the folder, and in the folders under it, to the new folder key.",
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
            404: errorResponse("No video is in the folder"),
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
        if (videos.length === 0) {
            return c.json({ error: "no video is in the folder" }, 404);
        }

        const moves = videos.map(v => ({ ...v, folderKey: to + v.folderKey.slice(from.length) }));

        // Uploads find their video by title and folder, so a moved video may not land on another's pair.
        const movedIds = moves.map(m => m.id);
        const taken = await db.video.findFirst({
            where: {
                id: { notIn: movedIds },
                OR: moves.map(m => ({ title: m.title, folderKey: m.folderKey })),
            },
            select: { id: true },
        });
        if (taken) {
            return c.json({ error: "a video with the same title is already in the new folder" }, 409);
        }

        await db.$transaction(moves.map(m => db.video.update({
            where: { id: m.id },
            data: { folderKey: m.folderKey },
        })));

        await renameRoleFolders([{ from, to }]);

        return c.json({ moved: moves.length }, 200);
    });
