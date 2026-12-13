import { createRoute, z } from "@hono/zod-openapi";
import type { Prisma } from "@prisma/client";
import { createRouter } from "@/server/lib/openapi/router";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { ServerError } from "@/server/lib/server-error";
import { listFolderKeys, type Db } from "@/server/lib/videos/visible-videos";
import { MAX_FOLDER_KEY_LENGTH, isInFolder, trimTrailingSlashes } from "@/lib/folder-path";
import { PERMISSIONS, type Role } from "@/lib/role";

const BUILT_IN_ROLES: readonly string[] = ["admin", "viewer", "guest"] satisfies Role[];

const MAX_ROLE_NAME_LENGTH = 50;

const FolderPath = z.string().trim().max(MAX_FOLDER_KEY_LENGTH).transform(trimTrailingSlashes).pipe(z.string().min(1));

const CreateRoleBody = z.object({
    name: z.string().trim().min(1).max(MAX_ROLE_NAME_LENGTH)
        .refine((name) => !name.includes(","), "must not contain a comma"),
    permissions: z.array(z.enum(PERMISSIONS))
        .refine((permissions) => permissions.includes("videos:review"), "must include videos:review")
        .transform((permissions) => PERMISSIONS.filter((permission) => permissions.includes(permission))),
    allFolders: z.boolean(),
    folders: z.array(FolderPath),
    exactFolders: z.array(FolderPath),
});

const UpdateRoleBody = CreateRoleBody.partial();

const RoleParams = z.object({
    id: z.string(),
});

const RoleResponse = z.object({
    id: z.string(),
    name: z.string(),
    permissions: z.array(z.string()),
    allFolders: z.boolean(),
    folders: z.array(z.string()),
    exactFolders: z.array(z.string()),
    builtIn: z.boolean(),
    userCount: z.number(),
});

const withUserCount = { _count: { select: { users: true } } } satisfies Prisma.RoleInclude;

function roleResponse(role: Prisma.RoleGetPayload<{ include: typeof withUserCount }>): z.infer<typeof RoleResponse> {
    return {
        id: role.id,
        name: role.name,
        permissions: role.permissions,
        allFolders: role.allFolders,
        folders: role.folders,
        exactFolders: role.exactFolders,
        builtIn: BUILT_IN_ROLES.includes(role.name),
        userCount: role._count.users,
    };
}

async function isNameTaken(db: Db, name: string, ownId?: string): Promise<boolean> {
    const roles = await db.role.findMany({ select: { id: true, name: true } });

    return roles.some((role) => role.id !== ownId && role.name.toLowerCase() === name.toLowerCase());
}

type FolderLists = { folders: string[]; exactFolders: string[] };

function existingFolders(folderKeys: string[], requested: string[], stored: string[]): string[] {
    const exists = (folder: string) => folderKeys.some((key) => isInFolder(key, folder));

    // A folder in `stored` that no longer exists is filtered out below, not refused.
    const unknown = requested.find((folder) => !exists(folder) && !stored.includes(folder));
    if (unknown !== undefined) {
        throw new ServerError(`folder not found: ${unknown}`, 400);
    }

    return [...new Set(requested.filter(exists))];
}

async function storableFolderLists(db: Db, allFolders: boolean, requested: FolderLists, stored: FolderLists): Promise<FolderLists> {
    if (allFolders) {
        return { folders: [], exactFolders: [] };
    }

    const folderKeys = await listFolderKeys(db);
    const existing = existingFolders(folderKeys, requested.folders, stored.folders);
    const folders = existing.filter((folder) => !existing.some((other) => other !== folder && isInFolder(folder, other)));

    // A folder in `folders` already gives the videos of every folder inside it.
    const exactFolders = existingFolders(folderKeys, requested.exactFolders, stored.exactFolders)
        .filter((folder) => !folders.some((other) => isInFolder(folder, other)));

    return { folders, exactFolders };
}

export const rolesRouter = createRouter()
    .openapi(createRoute({
        method: "get",
        summary: "List roles",
        description: "Lists the built-in roles first (admin, viewer, guest), then the custom roles by creation time.",
        path: "/",
        responses: {
            200: {
                description: "Every role with the number of users who hold it",
                content: {
                    "application/json": {
                        schema: z.object({ roles: z.array(RoleResponse) }),
                    },
                },
            },
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
        },
    }), async (c) => {
        const db = c.get("db");

        const roles = await db.role.findMany({
            include: withUserCount,
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });

        const builtIn = BUILT_IN_ROLES.flatMap((name) => roles.filter((role) => role.name === name));
        const custom = roles.filter((role) => !BUILT_IN_ROLES.includes(role.name));

        return c.json({ roles: [...builtIn, ...custom].map(roleResponse) }, 200);
    })
    .openapi(createRoute({
        method: "post",
        summary: "Create a role",
        description: "A role limited to folders may only name folders that exist: a video's folder or a parent of one.",
        path: "/",
        request: {
            body: {
                content: {
                    "application/json": {
                        schema: CreateRoleBody,
                    },
                },
            },
        },
        responses: {
            200: {
                description: "The created role",
                content: {
                    "application/json": {
                        schema: RoleResponse,
                    },
                },
            },
            400: errorResponse("Invalid name or permissions, or a folder that does not exist"),
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
            409: errorResponse("A role with this name already exists"),
        },
    }), async (c) => {
        const db = c.get("db");
        const { name, permissions, allFolders, folders, exactFolders } = c.req.valid("json");

        if (await isNameTaken(db, name)) {
            return c.json({ error: "a role with this name already exists" }, 409);
        }

        const role = await db.role.create({
            data: {
                name,
                permissions,
                allFolders,
                ...await storableFolderLists(db, allFolders, { folders, exactFolders }, { folders: [], exactFolders: [] }),
            },
            include: withUserCount,
        });

        return c.json(roleResponse(role), 200);
    })
    .openapi(createRoute({
        method: "patch",
        summary: "Update a role",
        description: [
            "Changes the fields that are sent and keeps the others.",
            "A stored folder that no longer exists is removed from the role.",
        ].join(" "),
        path: "/{id}",
        request: {
            params: RoleParams,
            body: {
                content: {
                    "application/json": {
                        schema: UpdateRoleBody,
                    },
                },
            },
        },
        responses: {
            200: {
                description: "The updated role",
                content: {
                    "application/json": {
                        schema: RoleResponse,
                    },
                },
            },
            400: errorResponse("Invalid name or permissions, or a new folder that does not exist"),
            401: errorResponse("Unauthorized"),
            403: errorResponse("A built-in role cannot be changed"),
            404: errorResponse("Role not found"),
            409: errorResponse("A role with this name already exists"),
        },
    }), async (c) => {
        const db = c.get("db");
        const { id } = c.req.valid("param");
        const body = c.req.valid("json");

        const stored = await db.role.findUnique({ where: { id } });
        if (!stored) {
            return c.json({ error: "role not found" }, 404);
        }

        if (BUILT_IN_ROLES.includes(stored.name)) {
            return c.json({ error: "a built-in role cannot be changed" }, 403);
        }

        const name = body.name ?? stored.name;
        if (await isNameTaken(db, name, id)) {
            return c.json({ error: "a role with this name already exists" }, 409);
        }

        const allFolders = body.allFolders ?? stored.allFolders;
        const requested = { folders: body.folders ?? stored.folders, exactFolders: body.exactFolders ?? stored.exactFolders };

        const role = await db.role.update({
            where: { id },
            data: {
                name,
                permissions: body.permissions,
                allFolders,
                ...await storableFolderLists(db, allFolders, requested, stored),
            },
            include: withUserCount,
        });

        return c.json(roleResponse(role), 200);
    })
    .openapi(createRoute({
        method: "delete",
        summary: "Delete a role",
        path: "/{id}",
        request: {
            params: RoleParams,
        },
        responses: {
            200: {
                description: "The role was deleted",
                content: {
                    "application/json": {
                        schema: z.object({ success: z.boolean() }),
                    },
                },
            },
            401: errorResponse("Unauthorized"),
            403: errorResponse("A built-in role cannot be deleted"),
            404: errorResponse("Role not found"),
            409: errorResponse("A user holds the role"),
        },
    }), async (c) => {
        const db = c.get("db");
        const { id } = c.req.valid("param");

        const stored = await db.role.findUnique({ where: { id }, include: withUserCount });
        if (!stored) {
            return c.json({ error: "role not found" }, 404);
        }

        if (BUILT_IN_ROLES.includes(stored.name)) {
            return c.json({ error: "a built-in role cannot be deleted" }, 403);
        }

        if (stored._count.users > 0) {
            return c.json({ error: "a user holds this role; give them another role first" }, 409);
        }

        await db.role.delete({ where: { id } });

        return c.json({ success: true }, 200);
    });
