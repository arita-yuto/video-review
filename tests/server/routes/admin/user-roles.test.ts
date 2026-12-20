import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/lib/db";
import { loginOidcUser } from "@/server/lib/login/oidc";
import { createRole, deleteRole } from "@/server/lib/roles/role-definitions";
import { signToken, tokenClaims } from "@/server/lib/token";
import { api } from "@/server";
import { builtInRoleId } from "@tests/mocks/authorize";

const unique = randomUUID().slice(0, 8);
const emailOf = (label: string) => `user-roles-${label}-${unique}@example.com`;
const customRoleName = `user-roles-qa-${unique}`;

async function createUser(label: string, role: "admin" | "viewer") {
    const email = emailOf(label);
    const user = await prisma.user.create({
        data: {
            email,
            displayName: `User Roles ${label}`,
            roles: { connect: { name: role } },
            identities: { create: { provider: "password", providerUid: email, secretHash: "unused" } },
        },
    });

    return user.id;
}

async function heldRoles(where: { id: string } | { email: string }) {
    const user = await prisma.user.findUniqueOrThrow({ where, select: { roles: { select: { name: true } } } });

    return user.roles.map((role) => role.name).sort();
}

describe("the roles a user holds", () => {
    let adminId: string;
    let authorization: string;
    let viewerRoleId: string;
    let adminRoleId: string;
    let customRoleId: string;

    function updateRoles(userId: string, roleIds: string[]) {
        return api("/admin/role-update", {
            method: "PATCH",
            headers: { "content-type": "application/json", authorization },
            body: JSON.stringify({ userId, roleIds }),
        });
    }

    function importCsv(lines: string[]) {
        return api("/admin/users/import", {
            method: "POST",
            headers: { "content-type": "application/json", authorization },
            body: JSON.stringify({ csv: lines.join("\n") }),
        });
    }

    beforeAll(async () => {
        adminId = await createUser("caller", "admin");
        const claims = await tokenClaims({ id: adminId, displayName: "User Roles caller", provider: "password" });
        authorization = `Bearer ${await signToken(claims)}`;

        viewerRoleId = await builtInRoleId("viewer");
        adminRoleId = await builtInRoleId("admin");
        customRoleId = (await createRole({ name: customRoleName, permissions: ["videos:review"], allFolders: true, folders: [], exactFolders: [] })).id;
    });

    afterAll(async () => {
        await prisma.user.deleteMany({ where: { email: { endsWith: `-${unique}@example.com` } } });
        await deleteRole(customRoleId);
    });

    it("role-update gives a user several roles", async () => {
        const userId = await createUser("several", "viewer");

        const promoted = await updateRoles(userId, [adminRoleId, customRoleId]);

        expect(promoted.status).toBe(200);
        expect(await heldRoles({ id: userId })).toEqual(["admin", customRoleName].sort());

        const demoted = await updateRoles(userId, [viewerRoleId, customRoleId]);

        expect(demoted.status).toBe(200);
        expect(await heldRoles({ id: userId })).toEqual([customRoleName, "viewer"].sort());
    });

    it("refuses to leave a user with no role, and refuses the guest role", async () => {
        const userId = await createUser("refused", "viewer");

        const none = await updateRoles(userId, []);
        const guest = await updateRoles(userId, [await builtInRoleId("guest")]);

        expect(none.status).toBe(400);
        expect(guest.status).toBe(400);
        expect(await heldRoles({ id: userId })).toEqual(["viewer"]);
    });

    it("refuses an admin changing their own roles", async () => {
        const res = await updateRoles(adminId, [adminRoleId, customRoleId]);

        expect(res.status).toBe(403);
        expect(await heldRoles({ id: adminId })).toEqual(["admin"]);
    });

    it("a user created by an admin, by a first SSO sign-in or by a CSV row holds the viewer role", async () => {
        const created = await api("/admin/create-user", {
            method: "POST",
            headers: { "content-type": "application/json", authorization },
            body: JSON.stringify({ email: emailOf("created"), pass: "secret-pass", displayName: "Created" }),
        });
        await loginOidcUser({ sub: `sub-${unique}`, email: emailOf("sso"), emailVerified: true, displayName: "SSO" });
        const imported = await importCsv([
            "name,email,pass,role",
            `Imported,${emailOf("imported")},secret-pass,`,
        ]);

        expect(created.status).toBe(200);
        expect(imported.status).toBe(200);
        expect(await heldRoles({ email: emailOf("created") })).toEqual(["viewer"]);
        expect(await heldRoles({ email: emailOf("sso") })).toEqual(["viewer"]);
        expect(await heldRoles({ email: emailOf("imported") })).toEqual(["viewer"]);
    });

    it("a CSV row with several role names gives all of them, and an empty role cell leaves the user's roles alone", async () => {
        const existingId = await createUser("kept", "viewer");
        expect((await updateRoles(existingId, [viewerRoleId, customRoleId])).status).toBe(200);

        const res = await importCsv([
            "id,name,email,pass,role,active",
            `,Several,${emailOf("csv-several")},secret-pass,"viewer,${customRoleName}",`,
            `${existingId},Kept renamed,,,,`,
        ]);

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ created: 1, updated: 1 });
        expect(await heldRoles({ email: emailOf("csv-several") })).toEqual([customRoleName, "viewer"].sort());
        expect(await heldRoles({ id: existingId })).toEqual([customRoleName, "viewer"].sort());
        expect((await prisma.user.findUniqueOrThrow({ where: { id: existingId } })).displayName).toBe("Kept renamed");
    });
});
