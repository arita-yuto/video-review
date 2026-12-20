import { vi } from "vitest";
import type { JwtPayload } from "jsonwebtoken";
import type { Role } from "@/lib/role";
import { allRoles } from "@/server/lib/roles/find-roles";
import { ServerError } from "@/server/lib/server-error";
import { authorize, type AuthIdentity } from "@/server/lib/token";
import { rolesGrant, type ScopedRole } from "@/server/lib/videos/role-scope";

export const builtInRoles = {
    admin: {
        id: "admin",
        name: "admin",
        permissions: ["videos:review", "team:use", "videos:manage", "comments:manage", "super:admin"],
        allFolders: true,
        folders: [],
        exactFolders: [],
    },
    viewer: {
        id: "viewer",
        name: "viewer",
        permissions: ["videos:review", "team:use"],
        allFolders: true,
        folders: [],
        exactFolders: [],
    },
    guest: {
        id: "guest",
        name: "guest",
        permissions: ["videos:review"],
        allFolders: false,
        folders: [],
        exactFolders: [],
    },
} satisfies Record<Role, ScopedRole>;

export async function builtInRoleId(name: Role): Promise<string> {
    const role = (await allRoles()).find((candidate) => candidate.name === name);

    if (!role) {
        throw new Error(`the ${name} role is missing from the Role table`);
    }

    return role.id;
}

export const apiTokenCaller = { type: "api-token" as const, roles: [builtInRoles.admin] };

export function jwtCaller(role: Role, decoded: JwtPayload = {}): Extract<AuthIdentity, { type: "jwt" }> {
    return { type: "jwt" as const, decoded: { roles: [builtInRoles[role].id], ...decoded }, roles: [builtInRoles[role]] };
}

// Spreads the real token module but forces the login gate to pass, so a route
// test drives the handler rather than the auth check.
export function withAuthorizePass(actual: typeof import("@/server/lib/token")) {
    return {
        ...actual,
        authorize: vi.fn(async () => apiTokenCaller),
    };
}

// Makes the mocked authorize judge like the real one for this caller, however many routers on the path call it.
export function authorizeAs(caller: AuthIdentity | null) {
    vi.mocked(authorize).mockImplementation(async (_req, permission) => {
        if (!caller) {
            throw new ServerError("unauthorized", 401);
        }
        if (!rolesGrant(caller.roles, permission)) {
            throw new ServerError("forbidden", 403);
        }
        return caller;
    });
}
