import { beforeEach, describe, expect, it, vi } from "vitest";
import { ServerError } from "@/server/lib/server-error";

const prismaMock = vi.hoisted(() => ({
    videoRevision: { findMany: vi.fn() },
    videoComment: { findMany: vi.fn() },
    video: { findUnique: vi.fn() },
}));

vi.mock("@/server/lib/db", () => ({ prisma: prismaMock }));

import { videoIdsForStorageKey, assertRoleCanSeeVideo } from "@/server/lib/videos/guest-access";
import { jwtCaller } from "@tests/mocks/authorize";

describe("videoIdsForStorageKey", () => {
    beforeEach(() => {
        prismaMock.videoRevision.findMany.mockReset();
        prismaMock.videoComment.findMany.mockReset();
    });

    it("reads the videoId from a thumbnail key without a lookup", async () => {
        await expect(videoIdsForStorageKey("thumbnails/vid-1/thumb.png")).resolves.toEqual(["vid-1"]);
        expect(prismaMock.videoRevision.findMany).not.toHaveBeenCalled();
    });

    it("matches a resolution variant key against the base revision filePath", async () => {
        prismaMock.videoRevision.findMany.mockResolvedValue([{ videoId: "vid-2" }]);
        await expect(videoIdsForStorageKey("videos/x/rev_001_480p.mp4")).resolves.toEqual(["vid-2"]);
        expect(prismaMock.videoRevision.findMany).toHaveBeenCalledWith({
            where: { filePath: { in: ["videos/x/rev_001.mp4", "videos/x/rev_001_480p.mp4"] } },
            select: { videoId: true },
            distinct: ["videoId"],
        });
    });

    it("matches a filmstrip sheet key against the revision filePath with any extension", async () => {
        prismaMock.videoRevision.findMany.mockResolvedValue([{ videoId: "vid-3" }]);
        await expect(videoIdsForStorageKey("videos/x/rev_001_strip_002.jpg")).resolves.toEqual(["vid-3"]);
        expect(prismaMock.videoRevision.findMany).toHaveBeenCalledWith({
            where: { filePath: { startsWith: "videos/x/rev_001." } },
            select: { videoId: true },
            distinct: ["videoId"],
        });
    });

    it("reaches a drawing's video through the comment", async () => {
        prismaMock.videoRevision.findMany.mockResolvedValue([]);
        prismaMock.videoComment.findMany.mockResolvedValue([{ videoId: "vid-4" }]);
        await expect(videoIdsForStorageKey("drawing/abc.png")).resolves.toEqual(["vid-4"]);
        expect(prismaMock.videoComment.findMany).toHaveBeenCalledWith({
            where: { drawingPath: "drawing/abc.png" },
            select: { videoId: true },
            distinct: ["videoId"],
        });
    });

    it("returns no video when nothing matches", async () => {
        prismaMock.videoRevision.findMany.mockResolvedValue([]);
        prismaMock.videoComment.findMany.mockResolvedValue([]);
        await expect(videoIdsForStorageKey("videos/unknown/none.mp4")).resolves.toEqual([]);
    });
});

describe("assertRoleCanSeeVideo", () => {
    const as = (role: "guest" | "viewer" | "admin") => jwtCaller(role, { id: "user-1" });

    beforeEach(() => {
        prismaMock.video.findUnique.mockReset();
    });

    it("lets viewers and admins through without a lookup", async () => {
        await expect(assertRoleCanSeeVideo("vid-1", as("viewer"))).resolves.toBeUndefined();
        await expect(assertRoleCanSeeVideo("vid-1", as("admin"))).resolves.toBeUndefined();
        expect(prismaMock.video.findUnique).not.toHaveBeenCalled();
    });

    it("allows a guest on a guest-visible video", async () => {
        prismaMock.video.findUnique.mockResolvedValue({ guestVisible: true });
        await expect(assertRoleCanSeeVideo("vid-1", as("guest"))).resolves.toBeUndefined();
    });

    it("forbids a guest on a non-visible or missing video", async () => {
        prismaMock.video.findUnique.mockResolvedValue(null);
        await expect(assertRoleCanSeeVideo("vid-1", as("guest"))).rejects.toBeInstanceOf(ServerError);
        expect(prismaMock.video.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "vid-1", AND: [{ OR: [{ folderKey: { in: [] } }, { guestVisible: true }] }] } }));
    });
});
