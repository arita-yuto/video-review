import "server-only";
import { prisma } from "@/server/lib/db";
import type { ScopedRole } from "@/server/lib/videos/role-scope";

let roleCopy: { roles: Map<string, ScopedRole>; loadedAt: number } | null = null;
let roleCopyLoad: Promise<Map<string, ScopedRole>> | null = null;
let roleCopyGeneration = 0;

export async function findRoles(roleIds: string[]): Promise<ScopedRole[]> {
    const roles = await currentRoles();

    return roleIds.flatMap((id) => roles.get(id) ?? []);
}

export async function allRoles(): Promise<ScopedRole[]> {
    return [...(await currentRoles()).values()];
}

export function dropRoleCopy(): void {
    roleCopyGeneration++;
    roleCopy = null;
    roleCopyLoad = null;
}

async function currentRoles(): Promise<Map<string, ScopedRole>> {
    const ROLE_COPY_LIFETIME_MS = 60_000;

    if (roleCopy && Date.now() - roleCopy.loadedAt < ROLE_COPY_LIFETIME_MS) {
        return roleCopy.roles;
    }

    if (!roleCopyLoad) {
        const load = loadRoleCopy().finally(() => {
            if (roleCopyLoad === load) {
                roleCopyLoad = null;
            }
        });
        roleCopyLoad = load;
    }

    return roleCopyLoad;
}

async function loadRoleCopy(): Promise<Map<string, ScopedRole>> {
    const generation = roleCopyGeneration;

    const rows = await prisma.role.findMany({
        select: { id: true, name: true, permissions: true, allFolders: true, folders: true, exactFolders: true },
    });
    const roles = new Map(rows.map((role) => [role.id, role]));

    // A write that dropped the copy during the read may be missing from these rows.
    if (generation === roleCopyGeneration) {
        roleCopy = { roles, loadedAt: Date.now() };
    }

    return roles;
}
