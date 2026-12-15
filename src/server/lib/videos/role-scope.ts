import "server-only";
import { ServerError } from "@/server/lib/server-error";
import { isInFolder } from "@/lib/folder-path";
import { PERMISSIONS } from "@/lib/role";
import type { Permission } from "@/lib/role";

export type ScopedRole = {
    id: string;
    name: string;
    permissions: string[];
    allFolders: boolean;
    // A path gives that folder and every folder under it.
    folders: string[];
    // A path gives only the videos whose folderKey equals it.
    exactFolders: string[];
};

export type GrantedFolders = { folders: string[]; exactFolders: string[] };

// Grants the static API token everything without reading the Role table.
export const FULL_ACCESS_ROLES: ScopedRole[] = [{
    id: "api-token",
    name: "api-token",
    permissions: [...PERMISSIONS],
    allFolders: true,
    folders: [],
    exactFolders: [],
}];

function grantingRoles(roles: ScopedRole[], permission: Permission): ScopedRole[] {
    return roles.filter((role) => role.permissions.includes(permission));
}

export function rolesGrant(roles: ScopedRole[], permission: Permission): boolean {
    return grantingRoles(roles, permission).length > 0;
}

// The folders the permission reaches; null when a role grants it on every folder.
export function grantedFolders(roles: ScopedRole[], permission: Permission): GrantedFolders | null {
    const granting = grantingRoles(roles, permission);

    if (granting.some((role) => role.allFolders)) {
        return null;
    }

    return {
        folders: [...new Set(granting.flatMap((role) => role.folders))],
        exactFolders: [...new Set(granting.flatMap((role) => role.exactFolders))],
    };
}

export function rolesGrantInFolder(roles: ScopedRole[], permission: Permission, folderKey: string): boolean {
    const granted = grantedFolders(roles, permission);

    if (granted === null) {
        return true;
    }

    return granted.folders.some((folder) => isInFolder(folderKey, folder)) || granted.exactFolders.includes(folderKey);
}

export function rolesGrantSubtree(roles: ScopedRole[], permission: Permission, folder: string): boolean {
    const granted = grantedFolders(roles, permission);

    // An exactFolders entry gives one folder's own videos, never the folders under it.
    return granted === null || granted.folders.some((other) => isInFolder(folder, other));
}

export function passesGate(roles: ScopedRole[], permission: Permission): boolean {
    // The admin screens are in no folder, so a role limited to folders does not open them.
    if (permission === "admin:access") {
        return grantedFolders(roles, permission) === null;
    }

    return rolesGrant(roles, permission);
}

export function gatePermissions(roles: ScopedRole[]): Permission[] {
    return PERMISSIONS.filter((permission) => passesGate(roles, permission));
}

// The part of a login or session response that says what the holder of these roles may open.
export function roleAccess(roles: ScopedRole[]): { permissions: Permission[]; roles: { id: string; name: string }[] } {
    return { permissions: gatePermissions(roles), roles: roles.map(({ id, name }) => ({ id, name })) };
}

export function assertGrantedInFolders(roles: ScopedRole[], permission: Permission, folderKeys: string[]): void {
    if (!folderKeys.every((folderKey) => rolesGrantInFolder(roles, permission, folderKey))) {
        throw new ServerError("forbidden", 403);
    }
}

export function assertGrantedSubtrees(roles: ScopedRole[], permission: Permission, folders: string[]): void {
    if (!folders.every((folder) => rolesGrantSubtree(roles, permission, folder))) {
        throw new ServerError("forbidden", 403);
    }
}
