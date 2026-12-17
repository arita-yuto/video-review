import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/lib/db";
import { createRole, deleteRole } from "@/server/lib/roles/role-definitions";
import { api } from "@/server";
import { apiTokenCaller, authorizeAs, builtInRoles, jwtCaller } from "@tests/mocks/authorize";

vi.mock("@/server/lib/token", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/server/lib/token")>();
    return { ...actual, authorize: vi.fn() };
});

const createdVideoIds: string[] = [];
const createdRoleIds: string[] = [];

async function createVideo(folderKey: string, title: string, deleted = false) {
    const id = randomUUID();
    await prisma.video.create({ data: { id, title, folderKey, deleted } });
    createdVideoIds.push(id);
    return id;
}

function move(body: { videos?: { id: string; folderKey: string }[]; folders?: { from: string; to: string }[] }) {
    return api("/videos/move", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    });
}

// The Folder rows these tests made, by the start of their names.
async function folderPaths(prefix: string) {
    const rows = await prisma.folder.findMany({ where: { path: { startsWith: prefix } }, orderBy: { path: "asc" } });
    return rows.map((row) => row.path);
}

async function folderOf(id: string) {
    return (await prisma.video.findUnique({ where: { id } }))?.folderKey;
}

describe("videos moveRouter (DB)", () => {
    const unique = randomUUID().slice(0, 8);

    beforeEach(() => {
        authorizeAs(apiTokenCaller);
    });

    afterAll(async () => {
        await prisma.video.deleteMany({ where: { id: { in: createdVideoIds } } });
        await prisma.folder.deleteMany({ where: { path: { contains: unique } } });

        for (const roleId of createdRoleIds) {
            await deleteRole(roleId);
        }
    });

    it("moves nothing when one video would land on a title already in its new folder", async () => {
        const source = `clash-src-${unique}`;
        const target = `clash-dst-${unique}`;
        const elsewhere = `clash-other-${unique}`;
        const same = await createVideo(source, `Same ${unique}`);
        const free = await createVideo(source, `Free ${unique}`);
        await createVideo(target, `Same ${unique}`);
        const loose = await createVideo(elsewhere, `Loose ${unique}`);

        const res = await move({ folders: [{ from: source, to: target }], videos: [{ id: loose, folderKey: target }] });

        expect(res.status).toBe(409);
        expect(await res.json()).toMatchObject({ titles: [`Same ${unique}`] });
        expect(await folderOf(same)).toBe(source);
        expect(await folderOf(free)).toBe(source);
        expect(await folderOf(loose)).toBe(elsewhere);
    });

    it("takes deleted videos along with their folder", async () => {
        const from = `deleted-src-${unique}`;
        const to = `deleted-dst-${unique}/inner`;
        const live = await createVideo(`${from}/scene`, `Live ${unique}`);
        const gone = await createVideo(`${from}/scene`, `Gone ${unique}`, true);

        const res = await move({ folders: [{ from, to }] });

        expect(res.status).toBe(200);
        expect(await folderOf(live)).toBe(`${to}/scene`);
        expect(await folderOf(gone)).toBe(`${to}/scene`);
    });

    it("refuses to move a folder into itself or a folder under it", async () => {
        const from = `self-${unique}`;
        const video = await createVideo(`${from}/sub`, `Self ${unique}`);

        expect((await move({ folders: [{ from, to: `${from}/sub/deeper` }] })).status).toBe(400);
        expect(await folderOf(video)).toBe(`${from}/sub`);
    });

    it("refuses anyone but an admin", async () => {
        const from = `viewer-src-${unique}`;
        const video = await createVideo(from, `Viewer ${unique}`);
        authorizeAs(jwtCaller("viewer"));

        const res = await move({ folders: [{ from, to: `viewer-dst-${unique}` }] });

        expect(res.status).toBe(403);
        expect(await folderOf(video)).toBe(from);
    });

    it("refuses a folder-limited manager a move whose source or destination is outside their folders", async () => {
        const managed = `scoped-a-${unique}`;
        const other = `scoped-b-${unique}`;
        const inside = await createVideo(managed, `Scoped inside ${unique}`);
        const outside = await createVideo(other, `Scoped outside ${unique}`);
        const manager = { id: "a-manager", name: "a-manager", permissions: ["videos:manage"], allFolders: false, folders: [managed], exactFolders: [] };
        authorizeAs({ ...jwtCaller("viewer"), roles: [builtInRoles.viewer, manager] });

        const leaving = await move({ videos: [{ id: inside, folderKey: other }] });
        const entering = await move({ videos: [{ id: outside, folderKey: managed }] });

        expect(leaving.status).toBe(403);
        expect(await folderOf(inside)).toBe(managed);
        expect(entering.status).toBe(403);
        expect(await folderOf(outside)).toBe(other);
    });

    it("a moved folder keeps the roles that name it", async () => {
        const from = `role-src-${unique}`;
        const to = `role-dst-${unique}`;
        const lookalike = `${from}2`;
        await createVideo(`${from}/a`, `Role A ${unique}`);
        await createVideo(`${from}/b`, `Role B ${unique}`);
        await createVideo(`${lookalike}/a`, `Role Lookalike ${unique}`);

        const fields = { permissions: ["videos:review" as const], allFolders: false, folders: [], exactFolders: [] };
        const named = await createRole({ ...fields, name: `move-named-${unique}`, folders: [`${from}/a`], exactFolders: [`${from}/b`] });
        const untouched = await createRole({ ...fields, name: `move-untouched-${unique}`, folders: [`${lookalike}/a`] });
        createdRoleIds.push(named.id, untouched.id);

        const res = await move({ folders: [{ from, to }] });

        expect(res.status).toBe(200);
        expect(await prisma.role.findUnique({ where: { id: named.id }, select: { folders: true, exactFolders: true } }))
            .toEqual({ folders: [`${to}/a`], exactFolders: [`${to}/b`] });
        expect(await prisma.role.findUnique({ where: { id: untouched.id }, select: { folders: true, exactFolders: true } }))
            .toEqual({ folders: [`${lookalike}/a`], exactFolders: [] });
    });

    it("moves role folders by the names they had before the move, when one destination lies inside another source", async () => {
        const x = `chain-x-${unique}`;
        const y = `chain-y-${unique}`;
        await createVideo(`${y}/z`, `Chain Outer ${unique}`);
        await createVideo(`${x}/${y}/z`, `Chain Inner ${unique}`);

        const fields = { permissions: ["videos:review" as const], allFolders: false, exactFolders: [] };
        const outer = await createRole({ ...fields, name: `move-chain-outer-${unique}`, folders: [`${y}/z`] });
        const inner = await createRole({ ...fields, name: `move-chain-inner-${unique}`, folders: [`${x}/${y}/z`] });
        createdRoleIds.push(outer.id, inner.id);

        const res = await move({ folders: [{ from: y, to: `${x}/${y}` }, { from: `${x}/${y}/z`, to: `${x}/z` }] });

        expect(res.status).toBe(200);
        expect((await prisma.role.findUnique({ where: { id: outer.id }, select: { folders: true } }))?.folders).toEqual([`${x}/${y}/z`]);
        expect((await prisma.role.findUnique({ where: { id: inner.id }, select: { folders: true } }))?.folders).toEqual([`${x}/z`]);
    });

    it("tells a folder-limited manager nothing about videos and folders outside their folders", async () => {
        const managed = `silent-a-${unique}`;
        const other = `silent-b-${unique}`;
        await createVideo(managed, `Silent inside ${unique}`);
        await createVideo(other, `Silent outside ${unique}`);
        const manager = { id: "a-manager", name: "a-manager", permissions: ["videos:manage"], allFolders: false, folders: [managed], exactFolders: [] };
        authorizeAs({ ...jwtCaller("viewer"), roles: [builtInRoles.viewer, manager] });

        const missingVideo = await move({ videos: [{ id: randomUUID(), folderKey: managed }] });
        const missingFolderOutside = await move({ folders: [{ from: `${other}/missing`, to: `${other}/elsewhere` }] });
        const missingFolderInside = await move({ folders: [{ from: `${managed}/missing`, to: `${managed}/elsewhere` }] });

        expect(missingVideo.status).toBe(403);
        expect(missingFolderOutside.status).toBe(403);
        expect(missingFolderInside.status).toBe(404);

        authorizeAs(apiTokenCaller);

        expect((await move({ videos: [{ id: randomUUID(), folderKey: managed }] })).status).toBe(404);
    });

    it("leaves the folder a video moved out of, now empty, in the list", async () => {
        const source = `left-src-${unique}`;
        const target = `left-dst-${unique}`;
        await prisma.folder.create({ data: { path: source } });
        const only = await createVideo(source, `Only ${unique}`);

        const res = await move({ videos: [{ id: only, folderKey: target }] });

        expect(res.status).toBe(200);
        expect(await folderOf(only)).toBe(target);
        expect(await folderPaths(`left-`)).toEqual([target, source]);
    });

    it("moves an empty folder, and the empty folders under it, like any other", async () => {
        const from = `hollow-src-${unique}`;
        const into = `hollow-dst-${unique}`;
        await prisma.folder.createMany({ data: [{ path: from }, { path: `${from}/inner` }, { path: into }] });

        const res = await move({ folders: [{ from, to: `${into}/${from}` }] });

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ moved: 0 });
        expect(await folderPaths(`hollow-`)).toEqual([into, `${into}/${from}`, `${into}/${from}/inner`]);
    });
});
