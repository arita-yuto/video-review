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

