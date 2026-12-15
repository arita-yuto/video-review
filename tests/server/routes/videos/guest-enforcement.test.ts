import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
    // A guest's scoped client is this same mock.
    $extends() {
        return this;
    },
    video: { findUnique: vi.fn() },
    videoRevision: { findFirst: vi.fn() },
}));

vi.mock("@/server/lib/db", () => ({ prisma: prismaMock }));

// Force the login gate to resolve as a guest.
vi.mock("@/server/lib/token", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/server/lib/token")>();
    const { jwtCaller } = await import("@tests/mocks/authorize");
    const guest = jwtCaller("guest");

    return {
        ...actual,
        authorize: vi.fn(async () => guest),
        authorizeMedia: vi.fn(async () => guest),
    };
});

vi.mock("@/server/lib/storage", () => ({
    VideoReviewStorage: {
        getDriver: () => ({
            type: () => "local",
            localBaseDirectory: "/tmp/vr-guest-enforcement-root",
        }),
    },
}));

import { api } from "@/server";

describe("guest metadata enforcement", () => {
    beforeEach(() => {
        prismaMock.video.findUnique.mockReset();
    });

    it("returns 403 for a guest on a non-visible video", async () => {
        prismaMock.video.findUnique.mockResolvedValue(null);
        const res = await api("/videos/vid-1");
        expect(res.status).toBe(403);
    });

    it("serves a guest-visible video to a guest", async () => {
        prismaMock.video.findUnique.mockResolvedValue({ id: "vid-1", guestVisible: true, revisions: [] });
        const res = await api("/videos/vid-1");
        expect(res.status).toBe(200);
    });
});

describe("guest media enforcement", () => {
    beforeEach(() => {
        prismaMock.video.findUnique.mockReset();
    });

    it("returns 403 for a guest on a non-visible video's media", async () => {
        prismaMock.video.findUnique.mockResolvedValue(null);
        const res = await api("/media/local/thumbnails/vid-1/thumb.png");
        expect(res.status).toBe(403);
    });

    it("passes the guest gate for a guest-visible video's media", async () => {
        prismaMock.video.findUnique.mockResolvedValue({ guestVisible: true });
        const res = await api("/media/local/thumbnails/vid-1/thumb.png");
        // The file does not exist on disk, so a 404 (not 403) proves the guest gate let it through.
        expect(res.status).not.toBe(403);
    });

    it("returns 403 for a guest on a non-visible video's resolved URL", async () => {
        prismaMock.video.findUnique.mockResolvedValue(null);
        const res = await api("/media/resolver/thumbnails/vid-1/thumb.png");

        expect(res.status).toBe(403);
        expect(prismaMock.video.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "vid-1", AND: [{ OR: [{ folderKey: { in: [] } }, { guestVisible: true }] }] } }));
    });
});
