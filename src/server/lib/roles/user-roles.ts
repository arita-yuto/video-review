import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/lib/db";
import { ServerError } from "@/server/lib/server-error";
import { allRoles } from "@/server/lib/roles/find-roles";

export const userRolesSelect = { roles: { select: { id: true, name: true } } } satisfies Prisma.UserSelect;

// The part of a transaction client that setUserRoles uses.
type RoleTransaction = Pick<typeof prisma, "user" | "role">;

export async function setUserRoles(userId: string, roleIds: string[], transaction?: RoleTransaction): Promise<{ id: string; name: string }[]> {
    const requestedIds = [...new Set(roleIds)];
    if (requestedIds.length === 0) {
        throw new ServerError("a user needs at least one role", 400);
    }

    const write = async (tx: RoleTransaction) => {
        const user = await tx.user.findUnique({ where: { id: userId }, select: userRolesSelect });
        if (!user) {
            throw new ServerError("user not found", 404);
        }

        const requested = await tx.role.findMany({ where: { id: { in: requestedIds } }, select: { id: true, name: true } });
        if (requested.length !== requestedIds.length) {
            throw new ServerError("role not found", 400);
        }

        if (requested.some((role) => role.name === "guest")) {
            throw new ServerError("the guest role belongs to guest logins", 400);
        }

        const isAdminRole = (role: { name: string }) => role.name === "admin";
        const losesAdmin = user.roles.some(isAdminRole) && !requested.some(isAdminRole);
        if (losesAdmin && await countAdmins(tx) <= 1) {
            throw new ServerError("the last admin cannot lose the admin role", 409);
        }

        const updated = await tx.user.update({
            where: { id: userId },
            data: { roles: { set: requested.map((role) => ({ id: role.id })) } },
            select: userRolesSelect,
        });

        return updated.roles;
    };

    return transaction ? write(transaction) : prisma.$transaction(write);
}

export async function roleIdsOf(subject: { id: string; provider: string }): Promise<string[]> {
    // The guest role is held by the login itself; anyone else holds the roles of their User row.
    if (subject.provider === "guest") {
        const guestRole = (await allRoles()).find((role) => role.name === "guest");

        if (!guestRole) {
            throw new ServerError("built-in role not found: guest", 500);
        }

        return [guestRole.id];
    }

    const user = await prisma.user.findUnique({ where: { id: subject.id }, select: { roles: { select: { id: true } } } });

    return user ? user.roles.map((role) => role.id) : [];
}

export async function countAdmins(client: Pick<typeof prisma, "user"> = prisma): Promise<number> {
    return client.user.count({ where: { roles: { some: { name: "admin" } } } });
}
