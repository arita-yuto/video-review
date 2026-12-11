import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/lib/db";

vi.mock("@/server/lib/token", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/server/lib/token")>(),
    authorize: vi.fn(),
}));

import type { AuthIdentity } from "@/server/lib/token";
import { authorizeAs } from "@tests/mocks/authorize";
import { api } from "@/server";

const createdVideoIds: string[] = [];

async function createVideoWithRevision(title: string, guestVisible: boolean) {
    const videoId = randomUUID();
    const revision = 1;

    await prisma.video.create({
        data: {
            id: videoId,
            title,
            folderKey: "guest-visibility-tests",
            guestVisible,
        },
    });

    await prisma.videoRevision.create({
        data: {
            id: randomUUID(),
            videoId,
            revision,
            filePath: `videos/test/${videoId}.mp4`,
            deleted: false,
        },
    });

    await prisma.video.update({
        where: { id: videoId },
        data: { latestRevisionNum: revision },
    });

    createdVideoIds.push(videoId);
    return videoId;
}

describe("videos as a guest (DB)", () => {
    const guest = { type: "jwt", decoded: { id: "guest-1", role: "guest" } } as AuthIdentity;
    let openVideoId: string;
    let closedVideoId: string;

    beforeAll(async () => {
        openVideoId = await createVideoWithRevision("Guest Visibility Open", true);
        closedVideoId = await createVideoWithRevision("Guest Visibility Closed", false);
        authorizeAs(guest);
    });

    afterAll(async () => {
        await prisma.video.updateMany({
            where: { id: { in: createdVideoIds } },
            data: { latestRevisionNum: null },
        });
        await prisma.videoRevision.deleteMany({ where: { videoId: { in: createdVideoIds } } });
        await prisma.video.deleteMany({ where: { id: { in: createdVideoIds } } });
    });

    it("leaves a video that is not open to guests out of a guest's video list", async () => {
        const res = await api("/videos");
        const ids = ((await res.json()) as Array<{ id: string }>).map((video) => video.id);

        expect(res.status).toBe(200);
        expect(ids).toContain(openVideoId);
        expect(ids).not.toContain(closedVideoId);
    });

    it("refuses a guest a video that is not open to guests", async () => {
        const closed = await api(`/videos/${closedVideoId}`);
        const open = await api(`/videos/${openVideoId}`);

        expect(closed.status).toBe(403);
        expect(open.status).toBe(200);
    });
});
