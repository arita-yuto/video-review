import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/lib/db";
import { api } from "@/server";
import { authorize } from "@/server/lib/token";
import { apiTokenCaller, builtInRoles, jwtCaller } from "@tests/mocks/authorize";

vi.mock("@/server/lib/token", async (importOriginal) => {
    const { withAuthorizePass } = await import("@tests/mocks/authorize");
    return withAuthorizePass(await importOriginal<typeof import("@/server/lib/token")>());
});

describe("videos patchVideoRouter guestVisible", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    async function patch(id: string, guestVisible: boolean) {
        vi.spyOn(prisma.video, "findUnique").mockResolvedValue({ id } as never);
        const update = vi.spyOn(prisma.video, "update").mockResolvedValue({ id, guestVisible } as never);

        const res = await api(`/videos/${id}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ guestVisible }),
        });
        return { res, update };
    }

    it("sets guestVisible true", async () => {
        const { res, update } = await patch("video-1", true);
        expect(res.status).toBe(200);
        expect(update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: "video-1" },
                data: expect.objectContaining({ guestVisible: true }),
            })
        );
    });

    it("sets guestVisible false", async () => {
        const { res, update } = await patch("video-2", false);
        expect(res.status).toBe(200);
        expect(update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: "video-2" },
                data: expect.objectContaining({ guestVisible: false }),
            })
        );
    });
});

describe("videos patchVideoRouter title and folderKey", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    async function patch(body: Record<string, string>, taken: boolean) {
        vi.spyOn(prisma.video, "findUnique").mockResolvedValue({ id: "video-1", title: "Opening", folderKey: "projectA" } as never);
        vi.spyOn(prisma.video, "findFirst").mockResolvedValue((taken ? { id: "video-2" } : null) as never);
        const update = vi.spyOn(prisma.video, "update").mockResolvedValue({ id: "video-1" } as never);
        const keepFolders = vi.spyOn(prisma.folder, "createMany").mockResolvedValue({ count: 0 } as never);

        const res = await api("/videos/video-1", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
        });
        return { res, update, keepFolders };
    }

    it("renames the video and moves it to another folder, which becomes a folder of its own", async () => {
        const { res, update, keepFolders } = await patch({ title: "Ending", folderKey: "projectB" }, false);

        expect(res.status).toBe(200);
        expect(keepFolders).toHaveBeenCalledWith({ data: [{ path: "projectB" }], skipDuplicates: true });
        expect(update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: "video-1" },
            data: expect.objectContaining({ title: "Ending", folderKey: "projectB" }),
        }));
    });

    it("refuses a title another video already has in that folder", async () => {
        const { res, update } = await patch({ folderKey: "projectB" }, true);

        expect(res.status).toBe(409);
        expect(update).not.toHaveBeenCalled();
    });

    it("refuses to move a video into a folder the caller does not manage", async () => {
        const manager = { id: "a-manager", name: "a-manager", permissions: ["videos:manage"], allFolders: false, folders: ["projectA"], exactFolders: [] };
        vi.mocked(authorize).mockResolvedValue({ ...jwtCaller("viewer"), roles: [builtInRoles.viewer, manager] });

        const { res, update } = await patch({ folderKey: "projectB" }, false);

        vi.mocked(authorize).mockResolvedValue(apiTokenCaller);
        expect(res.status).toBe(403);
        expect(update).not.toHaveBeenCalled();
    });
});
