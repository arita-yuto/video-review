import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/lib/db";
import { api } from "@/server";

vi.mock("@/server/lib/token", async (importOriginal) => {
    const { withAuthorizePass } = await import("@tests/mocks/authorize");
    return withAuthorizePass(await importOriginal<typeof import("@/server/lib/token")>());
});

const unique = randomUUID().slice(0, 8);
const createdRoleNames: string[] = [];
const createdUserIds: string[] = [];
const createdVideoIds: string[] = [];

function send(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown) {
    return api(`/admin/roles${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
}

async function createVideo(folderKey: string) {
    const id = randomUUID();
    createdVideoIds.push(id);

    await prisma.video.create({
        data: {
            id,
            title: `Role folder video ${unique}`,
            folderKey,
            deleted: false,
        },
    });
}

async function createRole(label: string) {
    const name = `${label}-${unique}`;
    createdRoleNames.push(name);

    const res = await send("POST", "", { name, permissions: ["videos:review", "videos:manage"], allFolders: true, folders: [], exactFolders: [] });
    expect(res.status).toBe(200);

    return await res.json() as { id: string; name: string };
}

describe("admin rolesRouter (DB)", () => {
    afterAll(async () => {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
        await prisma.role.deleteMany({ where: { name: { in: createdRoleNames } } });
        await prisma.video.deleteMany({ where: { id: { in: createdVideoIds } } });
        await prisma.folder.deleteMany({ where: { path: { contains: unique } } });
    });

    it("refuses to change or delete a built-in role", async () => {
        const admin = await prisma.role.findUniqueOrThrow({ where: { name: "admin" } });

        const patched = await send("PATCH", `/${admin.id}`, { permissions: ["videos:review"] });
        const deleted = await send("DELETE", `/${admin.id}`);

        expect(patched.status).toBe(403);
        expect(deleted.status).toBe(403);
        expect((await prisma.role.findUnique({ where: { name: "admin" } }))?.permissions)
            .toEqual(["videos:review", "team:use", "videos:manage", "comments:manage", "super:admin"]);
    });

    it("never stores a role without videos:review", async () => {
        const name = `no-review-${unique}`;
        createdRoleNames.push(name);

        const created = await send("POST", "", { name, permissions: ["videos:manage"], allFolders: true, folders: [], exactFolders: [] });

        expect(created.status).toBe(400);
        expect(await prisma.role.findUnique({ where: { name } })).toBeNull();

        const role = await createRole("keeps-review");

        const patched = await send("PATCH", `/${role.id}`, { permissions: ["team:use"] });

        expect(patched.status).toBe(400);
        expect((await prisma.role.findUnique({ where: { id: role.id } }))?.permissions).toEqual(["videos:review", "videos:manage"]);
    });

    it("never stores super:admin on a custom role", async () => {
        const name = `admin-screens-${unique}`;
        createdRoleNames.push(name);

        const created = await send("POST", "", {
            name,
            permissions: ["videos:review", "super:admin"],
            allFolders: true,
            folders: [],
            exactFolders: [],
        });

        expect(created.status).toBe(400);
        expect(await prisma.role.findUnique({ where: { name } })).toBeNull();

        const role = await createRole("stays-custom");

        const patched = await send("PATCH", `/${role.id}`, { permissions: ["videos:review", "super:admin"] });

        expect(patched.status).toBe(400);
        expect((await prisma.role.findUnique({ where: { id: role.id } }))?.permissions).toEqual(["videos:review", "videos:manage"]);
    });

    it("stores a custom role that holds comments:manage in every folder", async () => {
        const name = `comment-manager-${unique}`;
        createdRoleNames.push(name);

        const created = await send("POST", "", {
            name,
            permissions: ["videos:review", "comments:manage"],
            allFolders: true,
            folders: [],
            exactFolders: [],
        });

        expect(created.status).toBe(200);
        expect(await prisma.role.findUnique({ where: { name }, select: { permissions: true, allFolders: true } }))
            .toEqual({ permissions: ["videos:review", "comments:manage"], allFolders: true });
    });

    it("refuses a permission name outside PERMISSIONS, and stores nothing", async () => {
        const name = `old-permission-name-${unique}`;
        createdRoleNames.push(name);

        const created = await send("POST", "", {
            name,
            permissions: ["videos:review", "admin:access"],
            allFolders: true,
            folders: [],
            exactFolders: [],
        });

        expect(created.status).toBe(400);
        expect(await prisma.role.findUnique({ where: { name } })).toBeNull();

        const role = await createRole("keeps-current-names");

        const patched = await send("PATCH", `/${role.id}`, { permissions: ["videos:review", "admin:access"] });

        expect(patched.status).toBe(400);
        expect((await prisma.role.findUnique({ where: { id: role.id } }))?.permissions).toEqual(["videos:review", "videos:manage"]);
    });

    it("refuses to delete a role that a user still holds", async () => {
        const role = await createRole("held");
        const user = await prisma.user.create({
            data: { displayName: `Role holder ${unique}`, roles: { connect: { id: role.id } } },
        });
        createdUserIds.push(user.id);

        const held = await send("DELETE", `/${role.id}`);

        expect(held.status).toBe(409);
        expect(await prisma.role.findUnique({ where: { id: role.id }, include: { users: { select: { id: true } } } }))
            .toMatchObject({ id: role.id, users: [{ id: user.id }] });

        await prisma.user.update({ where: { id: user.id }, data: { roles: { disconnect: { id: role.id } } } });

        const free = await send("DELETE", `/${role.id}`);

        expect(free.status).toBe(200);
        expect(await prisma.role.findUnique({ where: { id: role.id } })).toBeNull();
    });

    it("deleting a held role with a destination role gives every holder the destination role, and takes no other role from anyone", async () => {
        const viewer = await prisma.role.findUniqueOrThrow({ where: { name: "viewer" } });
        const role = await createRole("moved-away");
        const destination = await createRole("move-destination");

        const onlyHolder = await prisma.user.create({
            data: { displayName: `Only the deleted role ${unique}`, roles: { connect: { id: role.id } } },
        });
        const viewerHolder = await prisma.user.create({
            data: { displayName: `Deleted role and viewer ${unique}`, roles: { connect: [{ id: role.id }, { id: viewer.id }] } },
        });
        const destinationHolder = await prisma.user.create({
            data: { displayName: `Already in the destination ${unique}`, roles: { connect: { id: destination.id } } },
        });
        createdUserIds.push(onlyHolder.id, viewerHolder.id, destinationHolder.id);

        const roleIdsOf = async (userId: string) => {
            const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { roles: { select: { id: true } } } });

            return user.roles.map((held) => held.id).sort();
        };

        const deleted = await send("DELETE", `/${role.id}?destinationRoleId=${destination.id}`);

        expect(deleted.status).toBe(200);
        expect(await roleIdsOf(onlyHolder.id)).toEqual([destination.id]);
        expect(await roleIdsOf(viewerHolder.id)).toEqual([destination.id, viewer.id].sort());
        expect(await roleIdsOf(destinationHolder.id)).toEqual([destination.id]);
        expect(await prisma.role.findUnique({ where: { id: role.id } })).toBeNull();
    });

    it("refuses to move holders to the guest role, the admin role or the role being deleted, and leaves the role and its holders as they were", async () => {
        const guest = await prisma.role.findUniqueOrThrow({ where: { name: "guest" } });
        const admin = await prisma.role.findUniqueOrThrow({ where: { name: "admin" } });
        const role = await createRole("stays-held");
        const user = await prisma.user.create({
            data: { displayName: `Stays in the role ${unique}`, roles: { connect: { id: role.id } } },
        });
        createdUserIds.push(user.id);

        const toGuest = await send("DELETE", `/${role.id}?destinationRoleId=${guest.id}`);
        const toAdmin = await send("DELETE", `/${role.id}?destinationRoleId=${admin.id}`);
        const toItself = await send("DELETE", `/${role.id}?destinationRoleId=${role.id}`);

        expect(toGuest.status).toBe(400);
        expect(toAdmin.status).toBe(400);
        expect(toItself.status).toBe(400);
        expect(await prisma.role.findUnique({ where: { id: role.id }, select: { id: true } })).toEqual({ id: role.id });
        expect(await prisma.user.findUnique({ where: { id: user.id }, select: { roles: { select: { id: true } } } }))
            .toEqual({ roles: [{ id: role.id }] });
    });

    it("keeps a folder's own videos apart from the folders that include what is under them", async () => {
        const parent = `own-videos-${unique}`;
        await createVideo(parent);
        await createVideo(`${parent}/a`);
        await createVideo(`${parent}/b`);

        const name = `own-videos-${unique}`;
        createdRoleNames.push(name);

        const created = await send("POST", "", {
            name,
            permissions: ["videos:review"],
            allFolders: false,
            folders: [`${parent}/a`],
            exactFolders: [parent],
        });

        expect(created.status).toBe(200);
        expect(await prisma.role.findUnique({ where: { name }, select: { folders: true, exactFolders: true } }))
            .toEqual({ folders: [`${parent}/a`], exactFolders: [parent] });
    });

    it("refuses a folder that does not exist, and stores nothing", async () => {
        const missing = `missing-folder-${unique}`;

        const inFoldersName = `missing-in-folders-${unique}`;
        const inExactFoldersName = `missing-in-exact-folders-${unique}`;
        createdRoleNames.push(inFoldersName, inExactFoldersName);

        const inFolders = await send("POST", "", {
            name: inFoldersName,
            permissions: ["videos:review"],
            allFolders: false,
            folders: [missing],
            exactFolders: [],
        });

        expect(inFolders.status).toBe(400);
        expect(await prisma.role.findUnique({ where: { name: inFoldersName } })).toBeNull();

        const inExactFolders = await send("POST", "", {
            name: inExactFoldersName,
            permissions: ["videos:review"],
            allFolders: false,
            folders: [],
            exactFolders: [missing],
        });

        expect(inExactFolders.status).toBe(400);
        expect(await prisma.role.findUnique({ where: { name: inExactFoldersName } })).toBeNull();
    });

    it("drops a folder that no longer exists when the role is saved, and keeps the rest", async () => {
        const parent = `drops-parent-${unique}`;
        const single = `drops-single-${unique}`;
        await createVideo(parent);
        await createVideo(`${parent}/a`);
        await createVideo(`${parent}/gone`);
        await createVideo(single);

        const name = `drops-gone-${unique}`;
        createdRoleNames.push(name);

        const created = await send("POST", "", {
            name,
            permissions: ["videos:review"],
            allFolders: false,
            folders: [`${parent}/a`, `${parent}/gone`],
            exactFolders: [parent, single],
        });
        expect(created.status).toBe(200);

        const role = await created.json() as { id: string };

        await prisma.video.deleteMany({ where: { folderKey: { in: [parent, `${parent}/a`, `${parent}/gone`, single] } } });
        await prisma.folder.deleteMany({ where: { path: { in: [`${parent}/gone`, single] } } });

        const saved = await send("PATCH", `/${role.id}`, { name });

        expect(saved.status).toBe(200);
        expect(await prisma.role.findUnique({ where: { id: role.id }, select: { folders: true, exactFolders: true } }))
            .toEqual({ folders: [`${parent}/a`], exactFolders: [parent] });
    });
});
