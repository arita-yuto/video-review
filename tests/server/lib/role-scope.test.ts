import { describe, expect, it } from "vitest";
import { permissionsInFolder, rolesGrantInFolder, rolesGrantSubtree, type ScopedRole } from "@/server/lib/videos/role-scope";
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

    it("lists for a folder only what the roles reaching that folder allow", () => {
        const reviewerAndTeam = [limited(["videos:review"], { folders: ["a"] }), limited(["videos:review", "team:use"], { folders: ["b"] })];

        expect(permissionsInFolder(reviewerAndTeam, "a")).toEqual(["videos:review"]);
        expect(permissionsInFolder(reviewerAndTeam, "b")).toEqual(["videos:review", "team:use"]);
        expect(permissionsInFolder(reviewerAndTeam, "c")).toEqual([]);
    });

    it("lists comments:manage only for the folder the role that holds it is limited to", () => {
        const viewerAndFolderCommentManager = [builtInRoles.viewer, limited(["videos:review", "comments:manage"], { folders: ["a"] })];

        expect(permissionsInFolder(viewerAndFolderCommentManager, "a")).toEqual(["videos:review", "team:use", "comments:manage"]);
        expect(permissionsInFolder(viewerAndFolderCommentManager, "b")).toEqual(["videos:review", "team:use"]);
    });

    it("lists an exactFolders role's permissions for the folder itself and not for a folder under it", () => {
        const exact = [limited(["videos:review", "videos:manage"], { exactFolders: ["x"] })];

        expect(permissionsInFolder(exact, "x")).toEqual(["videos:review", "videos:manage"]);
        expect(permissionsInFolder(exact, "x/sub")).toEqual([]);
    });

    it("lists everything an all-folders role has for any folder", () => {
        expect(permissionsInFolder([builtInRoles.admin], "anywhere/at/all")).toEqual(["videos:review", "team:use", "videos:manage", "comments:manage", "super:admin"]);
        expect(permissionsInFolder([builtInRoles.viewer], "anywhere/at/all")).toEqual(["videos:review", "team:use"]);
    });
});
