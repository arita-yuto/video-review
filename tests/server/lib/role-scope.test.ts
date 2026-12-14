import { describe, expect, it } from "vitest";
import { rolesGrantInFolder, rolesGrantSubtree, type ScopedRole } from "@/server/lib/videos/role-scope";
import { builtInRoles } from "@tests/mocks/authorize";

function limited(permissions: string[], scope: { folders?: string[]; exactFolders?: string[] }): ScopedRole {
    return {
        id: `limited-${permissions.join("+")}`,
        name: "limited",
        permissions,
        allFolders: false,
        folders: scope.folders ?? [],
        exactFolders: scope.exactFolders ?? [],
    };
}

describe("role scope", () => {
    it("keeps each role's permissions inside that role's folders, and out of a sibling folder that shares the prefix", () => {
        const reviewerAndManager = [limited(["videos:review"], { folders: ["a"] }), limited(["videos:manage"], { folders: ["b"] })];
        const viewerAndManager = [builtInRoles.viewer, limited(["videos:manage"], { folders: ["a"] })];
        const nestedManager = [limited(["videos:manage"], { folders: ["a/b"] })];

        expect(rolesGrantInFolder(reviewerAndManager, "videos:manage", "b")).toBe(true);
        expect(rolesGrantInFolder(reviewerAndManager, "videos:manage", "a")).toBe(false);
        expect(rolesGrantInFolder(viewerAndManager, "videos:manage", "a")).toBe(true);
        expect(rolesGrantInFolder(viewerAndManager, "videos:manage", "b")).toBe(false);

        expect(rolesGrantInFolder(nestedManager, "videos:manage", "a/b")).toBe(true);
        expect(rolesGrantInFolder(nestedManager, "videos:manage", "a/b/c")).toBe(true);
        expect(rolesGrantInFolder(nestedManager, "videos:manage", "a/bc")).toBe(false);
    });

    it("gives a folder's own videos through exactFolders, and nothing under it", () => {
        const exact = [limited(["videos:manage"], { exactFolders: ["x"] })];
        const whole = [limited(["videos:manage"], { folders: ["x"] })];

        expect(rolesGrantInFolder(exact, "videos:manage", "x")).toBe(true);
        expect(rolesGrantInFolder(exact, "videos:manage", "x/sub")).toBe(false);
        expect(rolesGrantSubtree(exact, "videos:manage", "x")).toBe(false);
        expect(rolesGrantSubtree(whole, "videos:manage", "x")).toBe(true);
    });
});
