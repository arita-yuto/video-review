import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/lib/db";
import { ServerError } from "@/server/lib/server-error";
import { listFolderKeys } from "@/server/lib/videos/visible-videos";
import { isInFolder } from "@/lib/folder-path";
import type { Permission, Role } from "@/lib/role";

const BUILT_IN_ROLES: readonly string[] = ["admin", "viewer", "guest"] satisfies Role[];

type FolderLists = { folders: string[]; exactFolders: string[] };

export type RoleFields = FolderLists & {
    name: string;
    permissions: Permission[];
    allFolders: boolean;
};

export type RoleSummary = {
    id: string;
    name: string;
    permissions: string[];
    allFolders: boolean;
    folders: string[];
    exactFolders: string[];
    builtIn: boolean;
    userCount: number;
};

const withUserCount = { _count: { select: { users: true } } } satisfies Prisma.RoleInclude;

function roleSummary(role: Prisma.RoleGetPayload<{ include: typeof withUserCount }>): RoleSummary {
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

async function isNameTaken(name: string, ownId?: string): Promise<boolean> {
    const roles = await prisma.role.findMany({ select: { id: true, name: true } });

    return roles.some((role) => role.id !== ownId && role.name.toLowerCase() === name.toLowerCase());
}

function existingFolders(folderKeys: string[], requested: string[], stored: string[]): string[] {
    const exists = (folder: string) => folderKeys.some((key) => isInFolder(key, folder));

    // A folder in `stored` that no longer exists is filtered out below, not refused.
    const unknown = requested.find((folder) => !exists(folder) && !stored.includes(folder));
    if (unknown !== undefined) {
        throw new ServerError(`folder not found: ${unknown}`, 400);
    }

    return [...new Set(requested.filter(exists))];
}

async function storableFolderLists(allFolders: boolean, requested: FolderLists, stored: FolderLists): Promise<FolderLists> {
    if (allFolders) {
        return { folders: [], exactFolders: [] };
    }

    const folderKeys = await listFolderKeys(prisma);
    const existing = existingFolders(folderKeys, requested.folders, stored.folders);
    const folders = existing.filter((folder) => !existing.some((other) => other !== folder && isInFolder(folder, other)));

    // A folder in `folders` already gives the videos of every folder inside it.
    const exactFolders = existingFolders(folderKeys, requested.exactFolders, stored.exactFolders)
        .filter((folder) => !folders.some((other) => isInFolder(folder, other)));

    return { folders, exactFolders };
}

export async function listRoles(): Promise<RoleSummary[]> {
    const roles = await prisma.role.findMany({
        include: withUserCount,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });

    const builtIn = BUILT_IN_ROLES.flatMap((name) => roles.filter((role) => role.name === name));
    const custom = roles.filter((role) => !BUILT_IN_ROLES.includes(role.name));

    return [...builtIn, ...custom].map(roleSummary);
}

export async function createRole(fields: RoleFields): Promise<RoleSummary> {
    const { name, permissions, allFolders, folders, exactFolders } = fields;

    if (await isNameTaken(name)) {
        throw new ServerError("a role with this name already exists", 409);
    }

    const role = await prisma.role.create({
        data: {
            name,
            permissions,
            allFolders,
            ...await storableFolderLists(allFolders, { folders, exactFolders }, { folders: [], exactFolders: [] }),
        },
        include: withUserCount,
    });

    return roleSummary(role);
}

export async function updateRole(id: string, changes: Partial<RoleFields>): Promise<RoleSummary> {
    const stored = await prisma.role.findUnique({ where: { id } });
    if (!stored) {
        throw new ServerError("role not found", 404);
    }

    if (BUILT_IN_ROLES.includes(stored.name)) {
        throw new ServerError("a built-in role cannot be changed", 403);
    }

    const name = changes.name ?? stored.name;
    if (await isNameTaken(name, id)) {
        throw new ServerError("a role with this name already exists", 409);
    }

    const allFolders = changes.allFolders ?? stored.allFolders;
    const requested = { folders: changes.folders ?? stored.folders, exactFolders: changes.exactFolders ?? stored.exactFolders };

    const role = await prisma.role.update({
        where: { id },
        data: {
            name,
            permissions: changes.permissions,
            allFolders,
            ...await storableFolderLists(allFolders, requested, stored),
        },
        include: withUserCount,
    });

    return roleSummary(role);
}

export async function deleteRole(id: string): Promise<void> {
    const stored = await prisma.role.findUnique({ where: { id }, include: withUserCount });
    if (!stored) {
        throw new ServerError("role not found", 404);
    }

    if (BUILT_IN_ROLES.includes(stored.name)) {
        throw new ServerError("a built-in role cannot be deleted", 403);
    }

    if (stored._count.users > 0) {
        throw new ServerError("a user holds this role; give them another role first", 409);
    }

    await prisma.role.delete({ where: { id } });
}
