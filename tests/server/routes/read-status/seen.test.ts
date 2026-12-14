import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/lib/db";
import { api } from "@/server";

const userId = vi.hoisted(() => "00000000-0000-4000-8000-0000000000aa");

vi.mock("@/server/lib/token", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/server/lib/token")>();
    const { jwtCaller } = await import("@tests/mocks/authorize");

    return { ...actual, authorize: vi.fn(async () => jwtCaller("viewer", { id: userId })) };
});

const videoId = randomUUID();

function open(revision: number) {
    return api("/read-status/seen", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ videoId, revision }),
    });
}

describe("read-status seenRouter (DB)", () => {
    afterAll(async () => {
        await prisma.userVideoReadStatus.deleteMany({ where: { userId } });
        await prisma.user.deleteMany({ where: { id: userId } });
    });

    it("moves forward to a newer revision and keeps it when an older one is opened again", async () => {
        await prisma.user.create({ data: { id: userId, displayName: "Seen" } });
        // Reading the comments makes the row first, with no revision seen yet.
        await prisma.userVideoReadStatus.create({ data: { userId, videoId, lastReadCommentId: "comment" } });

        expect((await open(2)).status).toBe(200);
        expect((await open(3)).status).toBe(200);
        expect((await open(2)).status).toBe(200);

        const res = await api("/read-status/seen");
        expect(await res.json()).toEqual({ seen: { [videoId]: 3 } });
    });
});
