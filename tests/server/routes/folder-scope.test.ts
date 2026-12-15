import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/lib/db";
import { createRole, deleteRole } from "@/server/lib/roles/role-definitions";
import { setUserRoles } from "@/server/lib/roles/user-roles";
import { VideoReviewStorage } from "@/server/lib/storage";
import { signToken, tokenClaims } from "@/server/lib/token";
import type { Permission } from "@/lib/role";
import { api, app } from "@/server";
import { builtInRoleId } from "@tests/mocks/authorize";

const unique = randomUUID().slice(0, 8);
const createdVideoIds: string[] = [];
const createdUserIds: string[] = [];
const createdRoleIds: string[] = [];

type Target = { video: string; revision: string; comment: string };

async function createTarget(folderKey: string, guestVisible = false): Promise<Target> {
    const video = randomUUID();
    const revision = randomUUID();

    await prisma.video.create({ data: { id: video, title: `Folder Scope ${video.slice(0, 8)}`, folderKey, guestVisible } });
    await prisma.videoRevision.create({
        data: { id: revision, videoId: video, revision: 1, filePath: `videos/folder-scope/${video}-rev1.mp4` },
    });
    await prisma.video.update({ where: { id: video }, data: { latestRevisionNum: 1 } });
    const comment = await prisma.videoComment.create({
        data: { videoId: video, videoRevNum: 1, userName: "Folder Scope", comment: "note", time: 1 },
    });

    createdVideoIds.push(video);
    return { video, revision, comment: comment.id };
}

const everyPermission: Permission[] = ["videos:review", "team:use", "videos:manage", "admin:access"];

async function createFolderRole(label: string, folders: string[], permissions = everyPermission) {
    // createRole refuses a folder that holds no video yet.
    const role = await createRole({ name: `folder-scope-${label}-${unique}`, permissions, allFolders: false, folders, exactFolders: [] });

    createdRoleIds.push(role.id);
    return role.id;
}

async function createCaller(roleIds: string[]) {
    const user = await prisma.user.create({
        data: { displayName: `Folder Scope ${unique}`, roles: { connect: { name: "viewer" } } },
    });
    createdUserIds.push(user.id);
    await setUserRoles(user.id, roleIds);

    const claims = await tokenClaims({ id: user.id, displayName: user.displayName, provider: "password" });
    return `Bearer ${await signToken(claims)}`;
}

afterAll(async () => {
    await prisma.userVideoReadStatus.deleteMany({ where: { OR: [{ userId: { in: createdUserIds } }, { videoId: { in: createdVideoIds } }] } });
    await prisma.videoEvent.deleteMany({ where: { videoRevision: { videoId: { in: createdVideoIds } } } });
    await prisma.videoComment.deleteMany({ where: { videoId: { in: createdVideoIds } } });
    await prisma.video.updateMany({ where: { id: { in: createdVideoIds } }, data: { latestRevisionNum: null } });
    await prisma.videoRevision.deleteMany({ where: { videoId: { in: createdVideoIds } } });
    await prisma.video.deleteMany({ where: { id: { in: createdVideoIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });

    for (const roleId of createdRoleIds) {
        await deleteRole(roleId);
    }
});

type RouteCase = {
    id: keyof Target;
    init?: RequestInit;
    // "ok" must answer 2xx inside the folder; "reached" may fail for a reason of its own, but not 401 or 403.
    inside: "ok" | "reached";
};

const json = (body: object): RequestInit => ({
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
});

const routeCases: Record<string, RouteCase> = {
    "GET /videos/:id": { id: "video", inside: "ok" },
    "PATCH /videos/:id": { id: "video", inside: "reached" },
    "GET /videos/:id/vcs-changes": { id: "video", inside: "reached" },
    "GET /videos/:id/vcs-summary": { id: "video", inside: "reached" },
    "GET /videos/:id/latest": { id: "video", inside: "ok" },
    "GET /videos/:id/revisions": { id: "video", inside: "ok" },
    "GET /videos/:id/events": { id: "video", inside: "ok" },
    "POST /videos/:id/metadata/annotate": { id: "revision", init: json({}), inside: "ok" },
    "PUT /videos/:id/metadata/upload": { id: "revision", init: json({ events: [] }), inside: "ok" },
    "GET /videos/:id/stream": { id: "video", inside: "ok" },
    "POST /videos/:id/stream/ping": { id: "video", inside: "reached" },
    "POST /videos/:id/sync/state": { id: "video", inside: "reached" },
    "PUT /videos/:id/sync/presenter": { id: "video", inside: "reached" },
    "GET /videos/:id/issue-status": { id: "video", inside: "reached" },
    "GET /comments/:id": { id: "comment", inside: "ok" },
    "GET /comments/:id/external-links": { id: "comment", inside: "ok" },
    "POST /comments/:id/issue": { id: "comment", inside: "reached" },
    "DELETE /comments/:id/drawing": { id: "comment", inside: "reached" },
    "POST /comments/:id/drawing/init": { id: "comment", inside: "reached" },
    "POST /comments/:id/drawing/finish": { id: "comment", inside: "reached" },
    "GET /comments/:id/transitions": { id: "comment", inside: "reached" },
    "POST /comments/:id/transitions": { id: "comment", inside: "reached" },
    "PUT /comments/:id/reactions/:kind": { id: "comment", inside: "ok" },
    "DELETE /comments/:id/reactions/:kind": { id: "comment", inside: "ok" },
};

async function statusOf(route: string, target: Target, authorization: string) {
    const [method, path] = route.split(" ");
    const { id, init } = routeCases[route];
    const res = await api(path.replace(":id", target[id]).replace(":kind", "thumbsUp"), {
        method,
        ...init,
        headers: { ...init?.headers, authorization },
    });

    // The event stream never ends by itself.
    await res.body?.cancel();
    return res.status;
}

describe("a caller whose role is limited to a folder", () => {
    let authorization: string;
    let inside: Target;
    let outside: Target;

    beforeAll(async () => {
        inside = await createTarget(`scope_${unique}/a/sub`);
        outside = await createTarget(`scope_${unique}/ab`, true);
        authorization = await createCaller([await createFolderRole("limited", [`scope_${unique}/a`])]);
    });

    it("has a case for every route under /videos/:id and /comments/:id", () => {
        const routes = new Set<string>();

        for (const { method, path } of app.routes) {
            const route = path.replace("/api/v1", "");

            if (method !== "ALL" && (route.startsWith("/videos/:id") || route.startsWith("/comments/:id"))) {
                routes.add(`${method} ${route}`);
            }
        }

        expect(Object.keys(routeCases).sort()).toEqual([...routes].sort());
    });

    it("does not refuse a folder-limited caller any route of a video inside the folder", async () => {
        const refused: string[] = [];

        for (const [route, { inside: expected }] of Object.entries(routeCases)) {
            const status = await statusOf(route, inside, authorization);
            const passed = expected === "ok" ? status >= 200 && status < 300 : status !== 401 && status !== 403;

            if (!passed) {
                refused.push(`${route}: ${status}`);
            }
        }

        expect(refused).toEqual([]);
    });

    it("refuses a folder-limited caller every route of a video outside the folder", async () => {
        const notRefused: string[] = [];

        for (const route of Object.keys(routeCases)) {
            const status = await statusOf(route, outside, authorization);

            if (status !== 403) {
                notRefused.push(`${route}: ${status}`);
            }
        }

        expect(notRefused).toEqual([]);
    });

    it("reads _ in a role's folder as a plain character", async () => {
        const lookalike = await createTarget(`scopeX${unique}/a/sub`);

        expect(await statusOf("GET /videos/:id", lookalike, authorization)).toBe(403);
    });

    it("does not open the admin routes to an admin role limited to folders", async () => {
        const res = await api("/admin/users", { headers: { authorization } });

        expect(res.status).toBe(403);
    });
});

describe("a caller whose roles grant different permissions on different folders", () => {
    let authorization: string;
    let managed: Target;
    let readOnly: Target;

    beforeAll(async () => {
        managed = await createTarget(`split_${unique}/a/x`);
        readOnly = await createTarget(`split_${unique}/b/x`);

        const managing = await createFolderRole("manage", [`split_${unique}/a`]);
        const reading = await createFolderRole("read", [`split_${unique}/b`], ["videos:review"]);
        authorization = await createCaller([managing, reading]);
    });

    it("keeps a role's other permissions out of a folder it only lets the caller read", async () => {
        const upload = vi.spyOn(VideoReviewStorage, "directUploadFromBuffer").mockResolvedValue();
        const issueForm = () => {
            const form = new FormData();

            form.set("baseURL", "http://localhost");
            form.set("issueType", "Bug");
            return form;
        };
        const thumbnailForm = (target: Target) => {
            const form = new FormData();

            form.set("videoId", target.video);
            form.set("file", new File([new Uint8Array([1])], "thumbnail.png", { type: "image/png" }));
            return form;
        };
        const calls: Record<string, { refusal: number; call: (target: Target) => Response | Promise<Response> }> = {
            "GET /media/download": {
                refusal: 403,
                call: (target) => api(`/media/download?videoId=${target.video}`, { headers: { authorization } }),
            },
            "POST /comments/:id/issue": {
                refusal: 403,
                call: (target) => api(`/comments/${target.comment}/issue`, { method: "POST", body: issueForm(), headers: { authorization } }),
            },
            "GET /comments/:id/transitions": {
                refusal: 403,
                call: (target) => api(`/comments/${target.comment}/transitions`, { headers: { authorization } }),
            },
            "PUT /comments/:id/reactions/:kind": {
                refusal: 403,
                call: (target) => api(`/comments/${target.comment}/reactions/thumbsUp`, { method: "PUT", headers: { authorization } }),
            },
            "POST /videos/:id/metadata/annotate": {
                refusal: 403,
                call: (target) => api(`/videos/${target.revision}/metadata/annotate`, {
                    method: "POST",
                    body: JSON.stringify({}),
                    headers: { "content-type": "application/json", authorization },
                }),
            },
            "PATCH /videos/:id": {
                refusal: 403,
                call: (target) => api(`/videos/${target.video}`, {
                    method: "PATCH",
                    body: JSON.stringify({ vcsWatchPaths: [] }),
                    headers: { "content-type": "application/json", authorization },
                }),
            },
            "PUT /thumbnail/upload": {
                refusal: 404,
                call: (target) => api("/thumbnail/upload", { method: "PUT", body: thumbnailForm(target), headers: { authorization } }),
            },
        };
        const offenders: string[] = [];

        const read = await api(`/videos/${readOnly.video}`, { headers: { authorization } });

        if (read.status !== 200) {
            offenders.push(`read-only GET /videos/:id: ${read.status}`);
        }

        for (const [route, { refusal, call }] of Object.entries(calls)) {
            const refused = await call(readOnly);
            const reached = await call(managed);

            await refused.body?.cancel();
            await reached.body?.cancel();

            if (refused.status !== refusal) {
                offenders.push(`read-only ${route}: ${refused.status}`);
            }

            if (reached.status === 401 || reached.status === 403 || reached.status === refusal) {
                offenders.push(`managed ${route}: ${reached.status}`);
            }
        }

        upload.mockRestore();
        expect(offenders).toEqual([]);
    });
});

describe("a caller who holds the viewer role and an admin role limited to a folder", () => {
    let authorization: string;
    let inside: Target;
    let outside: Target;

    beforeAll(async () => {
        inside = await createTarget(`edit_${unique}/a`);
        outside = await createTarget(`edit_${unique}/b`);
        authorization = await createCaller([await builtInRoleId("viewer"), await createFolderRole("folder-admin", [`edit_${unique}/a`])]);
    });

    function deleteComment(target: Target) {
        return api("/comments", {
            method: "PATCH",
            headers: { "content-type": "application/json", authorization },
            body: JSON.stringify({ id: target.comment, deleted: true }),
        });
    }

    async function isDeleted(target: Target) {
        return (await prisma.videoComment.findUniqueOrThrow({ where: { id: target.comment } })).deleted;
    }

    it("lets a folder-limited admin edit another person's comment inside the folder and refuses it outside", async () => {
        const allowed = await deleteComment(inside);
        const refused = await deleteComment(outside);

        expect(allowed.status).toBe(200);
        expect(await isDeleted(inside)).toBe(true);
        expect(refused.status).toBe(403);
        expect(await isDeleted(outside)).toBe(false);
    });
});
