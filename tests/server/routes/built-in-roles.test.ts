import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/lib/db";
import { signToken, tokenClaims } from "@/server/lib/token";
import { api } from "@/server";

const unique = randomUUID().slice(0, 8);
const createdVideoIds: string[] = [];
const createdUserIds: string[] = [];

type Target = { video: string; comment: string; folderKey: string };

async function createTarget(folderKey: string, guestVisible = false): Promise<Target> {
    const video = randomUUID();

    await prisma.video.create({ data: { id: video, title: `Built-in Roles ${video.slice(0, 8)}`, folderKey, guestVisible } });
    await prisma.videoRevision.create({
        data: { id: randomUUID(), videoId: video, revision: 1, filePath: `videos/built-in-roles/${video}-rev1.mp4` },
    });
    await prisma.video.update({ where: { id: video }, data: { latestRevisionNum: 1 } });
    const comment = await prisma.videoComment.create({
        data: { videoId: video, videoRevNum: 1, userName: "Built-in Roles", comment: "note", time: 1 },
    });

    createdVideoIds.push(video);
    return { video, comment: comment.id, folderKey };
}

async function createPerson(role: "admin" | "viewer") {
    const user = await prisma.user.create({
        data: { displayName: `Built-in ${role} ${unique}`, roles: { connect: { name: role } } },
    });
    createdUserIds.push(user.id);

    const claims = await tokenClaims({ id: user.id, displayName: user.displayName, provider: "password" });
    return `Bearer ${await signToken(claims)}`;
}

async function guestLogin() {
    const claims = await tokenClaims({ id: randomUUID(), displayName: "Built-in Guest", provider: "guest" });
    return `Bearer ${await signToken(claims)}`;
}

async function folderOf(videoId: string) {
    return (await prisma.video.findUnique({ where: { id: videoId } }))?.folderKey;
}

async function tryEverything(authorization: string, target: Target) {
    const moveTo = `${target.folderKey}-moved`;

    const list = await api("/videos", { headers: { authorization } });
    const listed = list.status === 200 && ((await list.json()) as { id: string }[]).some((video) => video.id === target.video);
    const react = await api(`/comments/${target.comment}/reactions/thumbsUp`, { method: "PUT", headers: { authorization } });
    const move = await api("/videos/move", {
        method: "POST",
        headers: { "content-type": "application/json", authorization },
        body: JSON.stringify({ videos: [{ id: target.video, folderKey: moveTo }] }),
    });
    const users = await api("/admin/users", { headers: { authorization } });

    return {
        listed,
        react: react.status,
        move: move.status,
        moved: await folderOf(target.video) === moveTo,
        users: users.status,
    };
}

afterAll(async () => {
    await prisma.videoComment.deleteMany({ where: { videoId: { in: createdVideoIds } } });
    await prisma.video.updateMany({ where: { id: { in: createdVideoIds } }, data: { latestRevisionNum: null } });
    await prisma.videoRevision.deleteMany({ where: { videoId: { in: createdVideoIds } } });
    await prisma.video.deleteMany({ where: { id: { in: createdVideoIds } } });
    await prisma.folder.deleteMany({ where: { path: { contains: unique } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
});

describe("the built-in roles the migration created", () => {
    it("a person holding the migrated viewer role reviews and uses team features in every folder, and is refused managing and the admin routes", async () => {
        const authorization = await createPerson("viewer");
        const target = await createTarget(`built-in-${unique}/viewer/deep`);

        expect(await tryEverything(authorization, target)).toEqual({ listed: true, react: 200, move: 403, moved: false, users: 403 });
    });

    it("a person holding the migrated admin role is refused nothing", async () => {
        const authorization = await createPerson("admin");
        const target = await createTarget(`built-in-${unique}/admin/deep`);

        expect(await tryEverything(authorization, target)).toEqual({ listed: true, react: 200, move: 200, moved: true, users: 200 });
    });

    it("a guest login reaches only the videos open to guests", async () => {
        const authorization = await guestLogin();
        const open = await createTarget(`built-in-${unique}/guest`, true);
        const closed = await createTarget(`built-in-${unique}/guest`, false);

        expect((await api(`/videos/${open.video}`, { headers: { authorization } })).status).toBe(200);
        expect((await api(`/videos/${closed.video}`, { headers: { authorization } })).status).toBe(403);
    });
});
