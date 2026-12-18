import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/lib/db";
import { createRole, deleteRole, updateRole } from "@/server/lib/roles/role-definitions";
import { setUserRoles } from "@/server/lib/roles/user-roles";
import { signToken, tokenClaims } from "@/server/lib/token";
import { api } from "@/server";
import { builtInRoleId } from "@tests/mocks/authorize";

const unique = randomUUID().slice(0, 8);
const folderA = `role-copy-${unique}/a`;
const folderB = `role-copy-${unique}/b`;
const createdVideoIds: string[] = [];
const createdUserIds: string[] = [];
const createdRoleIds: string[] = [];

async function createVideo(folderKey: string) {
    const id = randomUUID();

    await prisma.video.create({ data: { id, title: `Role Copy ${id.slice(0, 8)}`, folderKey } });
    createdVideoIds.push(id);

    return id;
}

async function createFolderRole(label: string, folders: string[]) {
    const role = await createRole({
        name: `role-copy-${label}-${unique}`,
        permissions: ["videos:review", "team:use"],
        allFolders: false,
        folders,
        exactFolders: [],
    });
    createdRoleIds.push(role.id);

    return role.id;
}

async function createPerson(roleIds: string[]) {
    const user = await prisma.user.create({
        data: { displayName: `Role Copy ${unique}`, roles: { connect: { name: "viewer" } } },
    });
    createdUserIds.push(user.id);
    await setUserRoles(user.id, roleIds);

    const claims = await tokenClaims({ id: user.id, displayName: user.displayName, provider: "password" });
    return { id: user.id, displayName: user.displayName, authorization: `Bearer ${await signToken(claims)}` };
}

async function statusOf(videoId: string, authorization: string) {
    return (await api(`/videos/${videoId}`, { headers: { authorization } })).status;
}

describe("the in-memory copy of the Role table", () => {
    let videoA: string;
    let videoB: string;

    beforeAll(async () => {
        videoA = await createVideo(folderA);
        videoB = await createVideo(folderB);
    });

    afterAll(async () => {
        await prisma.video.deleteMany({ where: { id: { in: createdVideoIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });

        const remaining = await prisma.role.findMany({ where: { id: { in: createdRoleIds } }, select: { id: true } });

        for (const role of remaining) {
            await deleteRole(role.id);
        }
    });

    it("a role changed through the roles module decides the very next request", async () => {
        const roleId = await createFolderRole("changed", [folderA]);
        const { authorization } = await createPerson([roleId]);

        expect(await statusOf(videoA, authorization)).toBe(200);
        expect(await statusOf(videoB, authorization)).toBe(403);

        await updateRole(roleId, { folders: [folderB] });

        expect(await statusOf(videoB, authorization)).toBe(200);
        expect(await statusOf(videoA, authorization)).toBe(403);
    });

    it("a token naming a deleted or unknown role opens nothing", async () => {
        const roleId = await createFolderRole("deleted", [folderA]);
        const person = await createPerson([roleId]);
        expect(await statusOf(videoA, person.authorization)).toBe(200);

        await setUserRoles(person.id, [await builtInRoleId("viewer")]);
        await deleteRole(roleId);

        const unknown = await signToken({ id: person.id, displayName: person.displayName, provider: "password", roles: [randomUUID()] });

        expect(await statusOf(videoA, person.authorization)).toBe(401);
        expect(await statusOf(videoA, `Bearer ${unknown}`)).toBe(401);
    });

    it("a token that still names a role that exists keeps that role when another of its roles is deleted", async () => {
        const deletedRoleId = await createFolderRole("one-of-two", [folderA]);
        const keptRoleId = await createFolderRole("other-of-two", [folderB]);
        const person = await createPerson([deletedRoleId, keptRoleId]);

        await deleteRole(deletedRoleId, keptRoleId);

        expect(await statusOf(videoB, person.authorization)).toBe(200);
        expect(await statusOf(videoA, person.authorization)).toBe(403);
    });

    it("a token naming only a deleted role is rejected, and a new token sees what the destination role grants", async () => {
        const roleId = await createFolderRole("moved-from", [folderA]);
        const destinationRoleId = await createFolderRole("moved-to", [folderB]);
        const person = await createPerson([roleId]);
        expect(await statusOf(videoA, person.authorization)).toBe(200);

        await deleteRole(roleId, destinationRoleId);

        expect(await statusOf(videoA, person.authorization)).toBe(401);
        expect(await statusOf(videoB, person.authorization)).toBe(401);

        const claims = await tokenClaims({ id: person.id, displayName: person.displayName, provider: "password" });
        const signedAgain = `Bearer ${await signToken(claims)}`;

        expect(await statusOf(videoB, signedAgain)).toBe(200);
        expect(await statusOf(videoA, signedAgain)).toBe(403);
    });

    it("two callers in a row each get their own folders", async () => {
        const callerA = await createPerson([await createFolderRole("caller-a", [folderA])]);
        const callerB = await createPerson([await createFolderRole("caller-b", [folderB])]);
        const seen: number[][] = [];

        for (let round = 0; round < 2; round++) {
            seen.push([
                await statusOf(videoA, callerA.authorization),
                await statusOf(videoB, callerA.authorization),
                await statusOf(videoA, callerB.authorization),
                await statusOf(videoB, callerB.authorization),
            ]);
        }

        expect(seen).toEqual([[200, 403, 403, 200], [200, 403, 403, 200]]);
    });

    it("a failed read of the Role table is an error, and the next request reads again", async () => {
        const row = { id: "role-1", name: "viewer", permissions: ["videos:review"], allFolders: true, folders: [], exactFolders: [] };
        const findMany = vi.fn().mockRejectedValueOnce(new Error("forced db failure")).mockResolvedValue([row]);

        vi.resetModules();
        vi.doMock("@/server/lib/db", () => ({ prisma: { role: { findMany } } }));

        const { findRoles } = await import("@/server/lib/roles/find-roles");

        await expect(findRoles(["role-1"])).rejects.toThrow("forced db failure");
        await expect(findRoles(["role-1"])).resolves.toEqual([row]);

        vi.doUnmock("@/server/lib/db");
        vi.resetModules();
    });
});
