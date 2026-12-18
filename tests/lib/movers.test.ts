import { describe, expect, it } from "vitest";
import type { VideoWithRevision } from "@/lib/db-types";
import { planMove, TOP } from "@/components/review/browser/video-tree/organize-tree/hooks/operations/movers";

const video = (id: string, folderKey: string) =>
    ({ id, title: id, folderKey, latestRevision: null }) as VideoWithRevision;

describe("planMove", () => {
    it("refuses the whole move when one video would land on Top", () => {
        const sources = [{ folderPath: "x/a" }, { video: video("1", "b") }];

        expect(planMove(sources, TOP)).toBeNull();
    });

    it("refuses a folder dropped into a folder under itself", () => {
        expect(planMove([{ folderPath: "a" }], "a/b")).toBeNull();
    });

    it("moves a picked folder's videos with the folder, not on their own", () => {
        const sources = [{ folderPath: "a" }, { video: video("1", "a/x") }];

        expect(planMove(sources, "c")).toEqual({ videos: [], folders: [{ from: "a", to: "c/a" }] });
    });

    it("leaves out what is already where it was dropped", () => {
        const sources = [{ video: video("1", "c") }, { video: video("2", "a") }];

        expect(planMove(sources, "c")).toEqual({ videos: [{ id: "2", folderKey: "c" }], folders: [] });
    });
});
