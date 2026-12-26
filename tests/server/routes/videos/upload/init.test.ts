import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/lib/db";

const mocks = vi.hoisted(() => ({
    createSession: vi.fn(),
    storageType: vi.fn(),
    uploadURL: vi.fn(),
}));

vi.mock("@/server/lib/token", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/server/lib/token")>(),
    authorize: vi.fn(),
}));

vi.mock("@/server/lib/upload-session", () => ({
    createSession: mocks.createSession,
}));

vi.mock("@/server/lib/storage", () => ({
    VideoReviewStorage: {
        type: mocks.storageType,
        uploadURL: mocks.uploadURL,
    },
}));

import { authorize } from "@/server/lib/token";
import { apiTokenCaller, authorizeAs, builtInRoles, jwtCaller } from "@tests/mocks/authorize";
import { api } from "@/server";

const createdVideoIds: string[] = [];

function multipartBody(fields: Record<string, string>) {
    const boundary = `----video-review-${randomUUID()}`;
    const parts = Object.entries(fields)
        .map(
            ([key, value]) =>
                `--${boundary}\r\n` +
                `Content-Disposition: form-data; name="${key}"\r\n\r\n` +
                `${value}\r\n`,
        )
        .join("");
    const body = `${parts}--${boundary}--\r\n`;
    return {
        body,
        contentType: `multipart/form-data; boundary=${boundary}`,
    };
}

describe("videos upload initRouter (DB)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.storageType.mockReturnValue("local");
        mocks.uploadURL.mockResolvedValue("https://example.test/upload");
    });

    afterAll(async () => {
        if (createdVideoIds.length === 0) return;
        await prisma.video.updateMany({
            where: { id: { in: createdVideoIds } },
            data: { latestRevisionNum: null },
        });
        await prisma.videoRevision.deleteMany({
            where: { videoId: { in: createdVideoIds } },
        });
        await prisma.video.deleteMany({
            where: { id: { in: createdVideoIds } },
        });
    });

    it("returns 401 when authorization fails", async () => {
        authorizeAs(null);

        const res = await api("/videos/upload/init", {
            method: "POST",
        });

        expect(res.status).toBe(401);
        await expect(res.json()).resolves.toEqual({ error: "unauthorized" });
    });

    it("returns 400 when required multipart fields are missing", async () => {
        authorizeAs(apiTokenCaller);

        const { body, contentType } = multipartBody({
            title: "missing-folder-key",
        });

        const res = await api("/videos/upload/init", {
            method: "POST",
            headers: { "content-type": contentType },
            body,
        });

        expect(res.status).toBe(400);
        await expect(res.json()).resolves.toEqual({ error: "missing parameter" });
    });

    it("creates draft video and returns upload URL for new title/folder", async () => {
        authorizeAs(apiTokenCaller);

        const title = `init-title-${randomUUID().slice(0, 8)}`;
        const folderKey = `init-folder-${randomUUID().slice(0, 8)}`;
        const scenePath = "videos/scenes/scene-01.mp4";

        mocks.createSession.mockImplementationOnce(async ({ storageKey }: { storageKey: string }) => ({
            id: "session-init-new",
            title,
            folderKey,
            scenePath,
            nextRev: 1,
            storage: "local",
            storageKey,
        }));

        const { body, contentType } = multipartBody({
            title,
            folderKey,
            scenePath,
        });

        const res = await api("/videos/upload/init", {
            method: "POST",
            headers: { "content-type": contentType },
            body,
        });

        expect(res.status).toBe(200);

        const video = await prisma.video.findFirst({
            where: { title, folderKey },
            select: { id: true, deleted: true, latestRevisionNum: true, scenePath: true },
        });
        expect(video).not.toBeNull();
        createdVideoIds.push(video!.id);
        // The file goes under the video id, so renaming the video later leaves its path alone.
        const expectedStorageKey = `videos/${video!.id}/rev_001.mp4`;

        await expect(res.json()).resolves.toEqual({
            url: "https://example.test/upload",
            session: {
                id: "session-init-new",
                title,
                folderKey,
                scenePath,
                nextRev: 1,
                storage: "local",
                storageKey: expectedStorageKey,
            },
            // The clients do not carry an upload size of their own; the server states it.
            chunkSize: 16 * 1024 * 1024,
        });

        expect(video).toEqual({
            id: video!.id,
            deleted: true,
            latestRevisionNum: null,
            scenePath,
        });

        expect(mocks.createSession).toHaveBeenCalledWith({
            nextRev: 1,
            title,
            folderKey,
            scenePath,
            vcsWatchPaths: [],
            originalFileName: null,
            storageKey: expectedStorageKey,
            storage: "local",
        });
        expect(mocks.uploadURL).toHaveBeenCalledWith(
            "session-init-new",
            expectedStorageKey,
            "video/mp4",
        );
    });

    it("passes vcsWatchPaths from multipart field to createSession", async () => {
        authorizeAs(apiTokenCaller);

        const title = `init-title-${randomUUID().slice(0, 8)}`;
        const folderKey = `init-folder-${randomUUID().slice(0, 8)}`;

        mocks.createSession.mockImplementationOnce(async ({ storageKey }: { storageKey: string }) => ({
            id: "session-init-vcs",
            title,
            folderKey,
            scenePath: undefined,
            nextRev: 1,
            storage: "local",
            storageKey,
        }));

        const { body, contentType } = multipartBody({
            title,
            folderKey,
            vcsWatchPaths: "Assets/Scenes/Opening, Assets/Scripts/Camera/",
        });

        const res = await api("/videos/upload/init", {
            method: "POST",
            headers: { "content-type": contentType },
            body,
        });

        expect(res.status).toBe(200);

        expect(mocks.createSession).toHaveBeenCalledWith(
            expect.objectContaining({
                vcsWatchPaths: ["Assets/Scenes/Opening", "Assets/Scripts/Camera/"],
            }),
        );

        const video = await prisma.video.findFirst({ where: { title, folderKey }, select: { id: true, vcsWatchPaths: true } });
        expect(video?.vcsWatchPaths).toEqual(["Assets/Scenes/Opening", "Assets/Scripts/Camera/"]);
        if (video) createdVideoIds.push(video.id);
    });

    it("refuses an upload into a folder outside the caller's roles", async () => {
        const unique = randomUUID().slice(0, 8);
        const title = `init-title-${unique}`;
        const folderKey = `init-outside-${unique}`;
        const manager = {
            id: "a-manager",
            name: "a-manager",
            permissions: ["videos:manage"],
            allFolders: false,
            folders: [`init-managed-${unique}`],
            exactFolders: [],
        };
        authorizeAs({ ...jwtCaller("viewer"), roles: [builtInRoles.viewer, manager] });

        const { body, contentType } = multipartBody({ title, folderKey });

        const res = await api("/videos/upload/init", {
            method: "POST",
            headers: { "content-type": contentType },
            body,
        });

        expect(res.status).toBe(403);
        expect(await prisma.video.count({ where: { title, folderKey } })).toBe(0);
        expect(mocks.createSession).not.toHaveBeenCalled();
    });

    it("adds a revision to the video named by videoId, whatever title and folderKey the form carries", async () => {
        authorizeAs(apiTokenCaller);

        const unique = randomUUID().slice(0, 8);
        const videoId = randomUUID();
        const title = `init-existing-title-${unique}`;
        const folderKey = `init-existing-folder-${unique}`;
        const formTitle = `init-form-title-${unique}`;
        const formFolderKey = `init-form-folder-${unique}`;

        await prisma.video.create({
            data: { id: videoId, title, folderKey, deleted: false, latestRevisionNum: null },
        });
        createdVideoIds.push(videoId);
        await prisma.videoRevision.create({
            data: { videoId, revision: 1, filePath: `videos/${videoId}/rev_001.mp4` },
        });
        await prisma.video.update({
            where: { id: videoId },
            data: { latestRevisionNum: 1 },
        });

        mocks.createSession.mockImplementationOnce(async ({ storageKey }: { storageKey: string }) => ({
            id: "session-init-revision",
            title,
            folderKey,
            nextRev: 2,
            storage: "local",
            storageKey,
        }));

        const { body, contentType } = multipartBody({
            videoId,
            title: formTitle,
            folderKey: formFolderKey,
        });

        const res = await api("/videos/upload/init", {
            method: "POST",
            headers: { "content-type": contentType },
            body,
        });

        expect(res.status).toBe(200);
        expect(mocks.createSession).toHaveBeenCalledTimes(1);
        expect(mocks.createSession).toHaveBeenCalledWith(
            expect.objectContaining({
                nextRev: 2,
                title,
                folderKey,
                storageKey: `videos/${videoId}/rev_002.mp4`,
            }),
        );
        expect(await prisma.video.count({ where: { title: formTitle } })).toBe(0);
    });

    it("keeps the video's scenePath and vcsWatchPaths when a revision upload names the video by videoId and sends neither", async () => {
        authorizeAs(apiTokenCaller);

        const unique = randomUUID().slice(0, 8);
        const videoId = randomUUID();
        const title = `init-kept-title-${unique}`;
        const folderKey = `init-kept-folder-${unique}`;
        const scenePath = `Assets/Scenes/Kept-${unique}.unity`;
        const vcsWatchPaths = [`Assets/Scenes/Kept-${unique}`, "Assets/Scripts/Camera/"];

        await prisma.video.create({
            data: { id: videoId, title, folderKey, scenePath, vcsWatchPaths, deleted: false, latestRevisionNum: null },
        });
        createdVideoIds.push(videoId);
        await prisma.videoRevision.create({
            data: { videoId, revision: 1, filePath: `videos/${videoId}/rev_001.mp4` },
        });
        await prisma.video.update({
            where: { id: videoId },
            data: { latestRevisionNum: 1 },
        });

        mocks.createSession.mockImplementationOnce(async ({ storageKey }: { storageKey: string }) => ({
            id: "session-init-kept",
            title,
            folderKey,
            nextRev: 2,
            storage: "local",
            storageKey,
        }));

        const { body, contentType } = multipartBody({ videoId });

        const res = await api("/videos/upload/init", {
            method: "POST",
            headers: { "content-type": contentType },
            body,
        });

        expect(res.status).toBe(200);
        expect(mocks.createSession).toHaveBeenCalledTimes(1);
        expect(mocks.createSession).toHaveBeenCalledWith(
            expect.objectContaining({
                nextRev: 2,
                scenePath,
                vcsWatchPaths,
            }),
        );
    });

    it("refuses a revision for a video in a folder outside the caller's roles, even when the form names a managed folder", async () => {
        const unique = randomUUID().slice(0, 8);
        const videoId = randomUUID();
        const title = `init-title-${unique}`;
        const managedFolderKey = `init-managed-${unique}`;
        const manager = {
            id: "a-manager",
            name: "a-manager",
            permissions: ["videos:manage"],
            allFolders: false,
            folders: [managedFolderKey],
            exactFolders: [],
        };
        authorizeAs({ ...jwtCaller("viewer"), roles: [builtInRoles.viewer, manager] });

        await prisma.video.create({
            data: { id: videoId, title, folderKey: `init-outside-${unique}`, deleted: false, latestRevisionNum: null },
        });
        createdVideoIds.push(videoId);

        const { body, contentType } = multipartBody({
            videoId,
            title,
            folderKey: managedFolderKey,
        });

        const res = await api("/videos/upload/init", {
            method: "POST",
            headers: { "content-type": contentType },
            body,
        });

        expect(res.status).toBe(403);
        expect(mocks.createSession).not.toHaveBeenCalled();
    });

    it("adds a revision to the video stored under a folderKey with a trailing slash instead of creating a second video", async () => {
        authorizeAs(apiTokenCaller);

        const unique = randomUUID().slice(0, 8);
        const videoId = randomUUID();
        const title = `init-stored-title-${unique}`;
        const storedFolderKey = `init-stored-${unique}/sc01/`;

        await prisma.video.create({
            data: { id: videoId, title, folderKey: storedFolderKey, deleted: false, latestRevisionNum: null },
        });
        createdVideoIds.push(videoId);
        await prisma.videoRevision.create({
            data: { videoId, revision: 1, filePath: `videos/${videoId}/rev_001.mp4` },
        });
        await prisma.video.update({
            where: { id: videoId },
            data: { latestRevisionNum: 1 },
        });

        mocks.createSession.mockImplementationOnce(async ({ storageKey }: { storageKey: string }) => ({
            id: "session-init-stored",
            title,
            folderKey: storedFolderKey,
            nextRev: 2,
            storage: "local",
            storageKey,
        }));

        const { body, contentType } = multipartBody({
            title,
            folderKey: `init-stored-${unique}/sc01`,
        });

        const res = await api("/videos/upload/init", {
            method: "POST",
            headers: { "content-type": contentType },
            body,
        });

        const videos = await prisma.video.findMany({ where: { title }, select: { id: true } });
        for (const video of videos) {
            if (video.id !== videoId) {
                createdVideoIds.push(video.id);
            }
        }

        expect(res.status).toBe(200);
        expect(videos).toEqual([{ id: videoId }]);
        expect(mocks.createSession).toHaveBeenCalledTimes(1);
        expect(mocks.createSession).toHaveBeenCalledWith(
            expect.objectContaining({
                nextRev: 2,
                title,
                folderKey: storedFolderKey,
                storageKey: `videos/${videoId}/rev_002.mp4`,
            }),
        );
    });

    it("stores a new video under the folderKey without the spaces and empty segments the form sent", async () => {
        authorizeAs(apiTokenCaller);

        const unique = randomUUID().slice(0, 8);
        const title = `init-normalized-title-${unique}`;

        mocks.createSession.mockImplementationOnce(async ({ storageKey }: { storageKey: string }) => ({
            id: "session-init-normalized",
            title,
            folderKey: `init-normalized-${unique}/sc02`,
            nextRev: 1,
            storage: "local",
            storageKey,
        }));

        const { body, contentType } = multipartBody({
            title,
            folderKey: ` /init-normalized-${unique}//sc02/ `,
        });

        const res = await api("/videos/upload/init", {
            method: "POST",
            headers: { "content-type": contentType },
            body,
        });

        const videos = await prisma.video.findMany({ where: { title }, select: { id: true, folderKey: true } });
        createdVideoIds.push(...videos.map((video) => video.id));

        expect(res.status).toBe(200);
        expect(videos.map((video) => video.folderKey)).toEqual([`init-normalized-${unique}/sc02`]);
    });
});
