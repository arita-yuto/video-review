import { describe, expect, it } from "vitest";
import {
    buildFolderTree,
    type FolderSelection,
    selectedLeaves,
    storedSelection,
} from "@/components/admin/roles-section/folder-tree";

const nodes = buildFolderTree(["a/b/c", "a/d", "e"]);

describe("role folder selection", () => {
    it.each<[string, FolderSelection]>([
        ["a whole parent folder", { folders: ["a"], exactFolders: [] }],
        ["only a parent's own videos", { folders: [], exactFolders: ["a"] }],
        ["a parent's own videos plus one child folder", { folders: ["a/d"], exactFolders: ["a"] }],
        ["only a deep child folder", { folders: ["a/b/c"], exactFolders: [] }],
    ])("stores %s unchanged after it is shown as ticked leaves and stored again", (_name, selection) => {
        const leaves = selectedLeaves(nodes, selection, false);

        expect(storedSelection(nodes, leaves)).toEqual(selection);
    });

    it("ticks only the parent's own videos when the parent is stored without its subfolders", () => {
        const leaves = selectedLeaves(nodes, { folders: [], exactFolders: ["a"] }, false);

        expect(leaves).toEqual(["a"]);
    });

    it("stores a parent whose leaves are all ticked as the whole folder, so a folder added under it later is covered", () => {
        const leavesUnderA = ["a", "a/b", "a/b/c", "a/d"];

        expect(storedSelection(nodes, leavesUnderA)).toEqual({ folders: ["a"], exactFolders: [] });
    });

    it("stops covering the whole parent once one child is unticked, keeping the parent's own videos and the other children", () => {
        const leaves = selectedLeaves(nodes, { folders: ["a"], exactFolders: [] }, false);
        const stored = storedSelection(nodes, leaves.filter(path => path !== "a/d"));

        expect(stored).toEqual({ folders: ["a/b"], exactFolders: ["a"] });
    });
});
