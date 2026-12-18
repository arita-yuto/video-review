import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/lib/db";
import { ServerError } from "@/server/lib/server-error";
import { dropRoleCopy } from "@/server/lib/roles/find-roles";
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

    assertStorablePermissions(permissions);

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

    dropRoleCopy();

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

    if (changes.permissions) {
        assertStorablePermissions(changes.permissions);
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

    dropRoleCopy();

    return roleSummary(role);
}

export async function deleteRole(id: string, destinationRoleId?: string): Promise<void> {
    await prisma.$transaction(async (tx) => {
        const stored = await tx.role.findUnique({ where: { id }, include: { users: { select: { id: true } } } });
        if (!stored) {
            throw new ServerError("role not found", 404);
        }

        if (BUILT_IN_ROLES.includes(stored.name)) {
            throw new ServerError("a built-in role cannot be deleted", 403);
        }

        if (destinationRoleId === undefined && stored.users.length > 0) {
            throw new ServerError("a user holds this role; give them another role first", 409);
        }

        if (destinationRoleId !== undefined) {
            if (destinationRoleId === id) {
                throw new ServerError("users cannot move to the role being deleted", 400);
            }

            const destination = await tx.role.findUnique({ where: { id: destinationRoleId }, select: { name: true } });
            if (!destination) {
                throw new ServerError("role not found", 400);
            }

            if (destination.name === "guest") {
                throw new ServerError("the guest role belongs to guest logins", 400);
            }

            if (destination.name === "admin") {
                throw new ServerError("users cannot move to the admin role", 400);
            }

            await tx.role.update({ where: { id: destinationRoleId }, data: { users: { connect: stored.users } } });
        }

        await tx.role.delete({ where: { id } });
    });

    dropRoleCopy();
}

export async function renameRoleFolders(moves: { from: string; to: string }[]): Promise<void> {
    if (moves.length === 0) {
        return;
    }

    const moveOf = (folder: string) => moves.find((move) => isInFolder(folder, move.from));
    const isRenamed = (folder: string) => moveOf(folder) !== undefined;

    // A folder is matched once, by the name it has before any of the moves.
    const renamedFolder = (folder: string) => {
        const move = moveOf(folder);

        return move ? `${move.to}${folder.slice(move.from.length)}` : folder;
    };
    const renamed = (folders: string[]) => [...new Set(folders.map(renamedFolder))];

    await prisma.$transaction(async (tx) => {
        const roles = await tx.role.findMany({ select: { id: true, folders: true, exactFolders: true } });
        const affected = roles.filter((role) => [...role.folders, ...role.exactFolders].some(isRenamed));

        for (const role of affected) {
            await tx.role.update({
                where: { id: role.id },
                data: { folders: renamed(role.folders), exactFolders: renamed(role.exactFolders) },
            });
        }
    });

    dropRoleCopy();
}

// A role keeps no grant on a deleted folder, or a folder made later under the same name would open to it.
export async function removeRoleFolders(removed: string[]): Promise<void> {
    if (removed.length === 0) {
        return;
    }

    const isRemoved = (folder: string) => removed.some((gone) => isInFolder(folder, gone));

    await prisma.$transaction(async (tx) => {
        const roles = await tx.role.findMany({ select: { id: true, folders: true, exactFolders: true } });
        const affected = roles.filter((role) => [...role.folders, ...role.exactFolders].some(isRemoved));

        for (const role of affected) {
            await tx.role.update({
                where: { id: role.id },
                data: {
                    folders: role.folders.filter((folder) => !isRemoved(folder)),
                    exactFolders: role.exactFolders.filter((folder) => !isRemoved(folder)),
                },
            });
        }
    });

    dropRoleCopy();
}

function assertStorablePermissions(permissions: Permission[]): void {
    if (!permissions.includes("videos:review")) {
        throw new ServerError("must include videos:review", 400);
    }

    if (permissions.includes("super:admin")) {
        throw new ServerError("super:admin belongs to the built-in admin role only", 400);
    }
}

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

    const folderKeys = await listFolderKeys(prisma, null);
    const existing = existingFolders(folderKeys, requested.folders, stored.folders);
    const folders = existing.filter((folder) => !existing.some((other) => other !== folder && isInFolder(folder, other)));

    // A folder in `folders` already gives the videos of every folder inside it.
    const exactFolders = existingFolders(folderKeys, requested.exactFolders, stored.exactFolders)
        .filter((folder) => !folders.some((other) => isInFolder(folder, other)));

    return { folders, exactFolders };
}
