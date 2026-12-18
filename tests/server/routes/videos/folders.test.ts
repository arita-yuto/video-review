import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/lib/db";
import { createRole, deleteRole } from "@/server/lib/roles/role-definitions";
import { api } from "@/server";
import { authorize } from "@/server/lib/token";
import { apiTokenCaller, builtInRoles, jwtCaller } from "@tests/mocks/authorize";

vi.mock("@/server/lib/token", async (importOriginal) => {
    const { withAuthorizePass } = await import("@tests/mocks/authorize");
    return withAuthorizePass(await importOriginal<typeof import("@/server/lib/token")>());
});

const createdVideoIds: string[] = [];
const createdRoleIds: string[] = [];

async function createVideo(folderKey: string, title: string) {
    const id = randomUUID();
    await prisma.video.create({
        data: {
            id,
            title,
            folderKey,
            deleted: false,
        },
    });
    createdVideoIds.push(id);
}

describe("videos foldersRouter (DB)", () => {
    const unique = randomUUID().slice(0, 8);
    const keyA = `folder-a-${unique}`;
    const keyB = `folder-b-${unique}`;

    beforeAll(async () => {
        await createVideo(keyB, `Video B1 ${unique}`);
        await createVideo(keyA, `Video A1 ${unique}`);
        await createVideo(keyA, `Video A2 ${unique}`);
    });

    afterAll(async () => {
        if (createdVideoIds.length === 0) return;
        await prisma.video.deleteMany({
            where: { id: { in: createdVideoIds } },
        });
    });

    it("returns unique folder keys in ascending order", async () => {
        const res = await api("/videos/folders", { method: "GET" });
        expect(res.status).toBe(200);

        const body = (await res.json()) as string[];
        const filtered = body.filter((k) => k === keyA || k === keyB);

        expect(filtered).toEqual([keyA, keyB]);
    });

    it("returns 500 when folder query fails", async () => {
        vi.resetModules();
        vi.doMock("@/server/lib/db", () => ({
            prisma: {
                video: {
                    findMany: vi.fn().mockRejectedValueOnce(new Error("forced db failure")),
                },
            },
        }));

        const { api: mockedApi } = await import("@/server");
        const res = await mockedApi("/videos/folders", { method: "GET" });

        expect(res.status).toBe(500);
        await expect(res.json()).resolves.toEqual({ error: "Failed to fetch folders" });

        vi.doUnmock("@/server/lib/db");
        vi.resetModules();
    });
});

describe("videos foldersRouter rename (DB)", () => {
    const unique = randomUUID().slice(0, 8);
    const from = `rename-${unique}`;
    const to = `renamed-${unique}`;

    afterAll(async () => {
        await prisma.video.deleteMany({ where: { id: { in: createdVideoIds } } });
        await prisma.folder.deleteMany({ where: { path: { contains: unique } } });

        for (const roleId of createdRoleIds) {
            await deleteRole(roleId);
        }
    });

    function rename(body: { from: string; to: string }) {
        return api("/videos/folders", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
        });
    }

    async function folderOf(title: string) {
        return (await prisma.video.findFirst({ where: { title } }))?.folderKey;
    }

    it("moves the folder and the folders under it, and leaves a folder with a longer name alone", async () => {
        await createVideo(from, `Top ${unique}`);
        await createVideo(`${from}/scene01`, `Child ${unique}`);
        await createVideo(`${from}-other`, `Sibling ${unique}`);

        const res = await rename({ from, to });

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ moved: 2 });
        expect(await folderOf(`Top ${unique}`)).toBe(to);
        expect(await folderOf(`Child ${unique}`)).toBe(`${to}/scene01`);
        expect(await folderOf(`Sibling ${unique}`)).toBe(`${from}-other`);
    });

    it("refuses when a video with the same title is already in the new folder, and moves nothing", async () => {
        const source = `clash-${unique}`;
        const target = `clash-target-${unique}`;
        await createVideo(source, `Same ${unique}`);
        await createVideo(source, `Only here ${unique}`);
        await createVideo(target, `Same ${unique}`);

        const res = await rename({ from: source, to: target });

        expect(res.status).toBe(409);
        expect(await folderOf(`Only here ${unique}`)).toBe(source);
    });

    it("renames a folder whose name has _ without moving a folder that differs at that character", async () => {
        const underscored = `a_b-${unique}`;
        const lookalike = `aXb-${unique}`;
        const renamed = `c-${unique}`;
        await createVideo(`${underscored}/x`, `Underscored ${unique}`);
        await createVideo(`${lookalike}/x`, `Lookalike ${unique}`);

        const res = await rename({ from: underscored, to: renamed });

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ moved: 1 });
        expect(await folderOf(`Underscored ${unique}`)).toBe(`${renamed}/x`);
        expect(await folderOf(`Lookalike ${unique}`)).toBe(`${lookalike}/x`);
    });

    it("refuses to rename a folder to a name outside the caller's roles", async () => {
        const managed = `scoped-a-${unique}`;
        await createVideo(managed, `Scoped ${unique}`);
        const manager = { id: "a-manager", name: "a-manager", permissions: ["videos:manage"], allFolders: false, folders: [managed], exactFolders: [] };
        vi.mocked(authorize).mockResolvedValue({ ...jwtCaller("viewer"), roles: [builtInRoles.viewer, manager] });

        const res = await rename({ from: managed, to: `scoped-b-${unique}` });

        vi.mocked(authorize).mockResolvedValue(apiTokenCaller);
        expect(res.status).toBe(403);
        expect(await folderOf(`Scoped ${unique}`)).toBe(managed);
    });

    it("refuses to rename a folder for a caller who manages only that folder's own videos", async () => {
        const own = `exact-a-${unique}`;
        const target = `exact-b-${unique}`;
        await createVideo(own, `Exact ${unique}`);
        const manager = { id: "exact-manager", name: "exact-manager", permissions: ["videos:manage"], allFolders: false, folders: [], exactFolders: [own, target] };
        vi.mocked(authorize).mockResolvedValue({ ...jwtCaller("viewer"), roles: [builtInRoles.viewer, manager] });

        const res = await rename({ from: own, to: target });

        vi.mocked(authorize).mockResolvedValue(apiTokenCaller);
        expect(res.status).toBe(403);
        expect(await folderOf(`Exact ${unique}`)).toBe(own);
    });

    it("a renamed folder keeps the roles that name it", async () => {
        const source = `role-src-${unique}`;
        const target = `role-dst-${unique}`;
        const lookalike = `${source}2`;
        await createVideo(`${source}/a`, `Role A ${unique}`);
        await createVideo(`${source}/b`, `Role B ${unique}`);
        await createVideo(`${lookalike}/a`, `Role Lookalike ${unique}`);

        const fields = { permissions: ["videos:review" as const], allFolders: false, folders: [], exactFolders: [] };
        const named = await createRole({ ...fields, name: `rename-named-${unique}`, folders: [`${source}/a`], exactFolders: [`${source}/b`] });
        const untouched = await createRole({ ...fields, name: `rename-untouched-${unique}`, folders: [`${lookalike}/a`] });
        createdRoleIds.push(named.id, untouched.id);

        const res = await rename({ from: source, to: target });

        expect(res.status).toBe(200);
        expect(await prisma.role.findUnique({ where: { id: named.id }, select: { folders: true, exactFolders: true } }))
            .toEqual({ folders: [`${target}/a`], exactFolders: [`${target}/b`] });
        expect(await prisma.role.findUnique({ where: { id: untouched.id }, select: { folders: true, exactFolders: true } }))
            .toEqual({ folders: [`${lookalike}/a`], exactFolders: [] });
    });
});


describe("videos foldersRouter empty folders (DB)", () => {
    const unique = randomUUID().slice(0, 8);
    const root = `empty-${unique}`;
    const roleIds: string[] = [];

    afterAll(async () => {
        await prisma.video.deleteMany({ where: { id: { in: createdVideoIds } } });
        await prisma.folder.deleteMany({ where: { path: { startsWith: root } } });

        for (const roleId of roleIds) {
            await deleteRole(roleId);
        }
        vi.mocked(authorize).mockResolvedValue(apiTokenCaller);
    });

    const send = (method: string, body: object) => api("/videos/folders", {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    });

    async function listed() {
        const res = await api("/videos/folders", { method: "GET" });
        return ((await res.json()) as string[]).filter((key) => key.startsWith(root));
    }

    it("lists a folder that was made, and the folders above it, before any video is in it", async () => {
        const res = await send("POST", { path: ` ${root}/made / child/ ` });

        expect(res.status).toBe(201);
        expect(await res.json()).toEqual({ path: `${root}/made/child` });
        expect(await listed()).toEqual([root, `${root}/made`, `${root}/made/child`]);
    });

    it("refuses to make a folder that is already there", async () => {
        const res = await send("POST", { path: `${root}/made` });

        expect(res.status).toBe(409);
    });

    it("refuses to make a folder outside the caller's roles", async () => {
        const manager = { id: "m", name: "m", permissions: ["videos:manage"], allFolders: false, folders: [`${root}/made`], exactFolders: [] };
        vi.mocked(authorize).mockResolvedValue({ ...jwtCaller("viewer"), roles: [builtInRoles.viewer, manager] });

        const res = await send("POST", { path: `${root}/elsewhere` });

        vi.mocked(authorize).mockResolvedValue(apiTokenCaller);
        expect(res.status).toBe(403);
        expect(await listed()).not.toContain(`${root}/elsewhere`);
    });

    it("keeps the folder of a deleted video in the list", async () => {
        const kept = `${root}/kept`;
        await createVideo(kept, `Kept ${unique}`);

        await prisma.video.updateMany({ where: { title: `Kept ${unique}` }, data: { deleted: true } });

        expect(await listed()).toContain(kept);
    });

    it("shows a caller only the empty folders their roles reach", async () => {
        await send("POST", { path: `${root}/client-a/shots` });
        await send("POST", { path: `${root}/client-b` });
        const client = { id: "c", name: "c", permissions: ["videos:review"], allFolders: false, folders: [`${root}/client-a`], exactFolders: [] };
        vi.mocked(authorize).mockResolvedValue({ ...jwtCaller("viewer"), roles: [client] });

        const keys = await listed();

        vi.mocked(authorize).mockResolvedValue(apiTokenCaller);
        expect(keys).toEqual([`${root}/client-a`, `${root}/client-a/shots`]);
    });

    it("renames an empty folder with the folders under it", async () => {
        const res = await send("PATCH", { from: `${root}/client-a`, to: `${root}/client-z` });

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ moved: 0 });
        const keys = await listed();
        expect(keys).toContain(`${root}/client-z/shots`);
        expect(keys).not.toContain(`${root}/client-a`);
    });

    it("answers 404 when renaming a folder that is not there", async () => {
        const res = await send("PATCH", { from: `${root}/nowhere`, to: `${root}/somewhere` });

        expect(res.status).toBe(404);
    });

    it("refuses to delete a folder while a video is in a folder under it", async () => {
        const held = `${root}/held`;
        await createVideo(`${held}/inner`, `Held ${unique}`);
        await send("POST", { path: `${held}/empty` });

        const res = await send("DELETE", { path: held });

        expect(res.status).toBe(409);
        expect(await listed()).toContain(`${held}/empty`);
    });

    it("deletes a folder whose only video is deleted", async () => {
        const purged = `${root}/purged`;
        await createVideo(purged, `Purged ${unique}`);

        await prisma.video.updateMany({ where: { title: `Purged ${unique}` }, data: { deleted: true } });

        const res = await send("DELETE", { path: purged });

        expect(res.status).toBe(200);
        expect(await listed()).not.toContain(purged);
    });

    it("deletes an empty folder with the folders under it, leaves the one above, and takes it off the roles", async () => {
        const gone = `${root}/client-z`;
        const fields = { permissions: ["videos:review" as const], allFolders: false, folders: [], exactFolders: [] };
        const role = await createRole({ ...fields, name: `delete-${unique}`, folders: [gone, `${root}/client-b`], exactFolders: [`${gone}/shots`] });
        roleIds.push(role.id);

        const res = await send("DELETE", { path: gone });

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ deleted: 2 });
        const keys = await listed();
        expect(keys).not.toContain(gone);
        expect(keys).not.toContain(`${gone}/shots`);
        expect(keys).toContain(root);
        expect(await prisma.role.findUnique({ where: { id: role.id }, select: { folders: true, exactFolders: true } }))
            .toEqual({ folders: [`${root}/client-b`], exactFolders: [] });
    });

    it("answers 404 when deleting a folder that is not there", async () => {
        const res = await send("DELETE", { path: `${root}/client-z` });

        expect(res.status).toBe(404);
    });
});
