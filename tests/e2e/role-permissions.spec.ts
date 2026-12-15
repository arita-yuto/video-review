import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

// Seeded admin user (see prisma/seed/user.ts).
const ADMIN = { email: "Bocchi@example.com", password: "pass123" };

// The demo seed puts these two videos in different folders and gives both a comment by Kita.
const VIDEO_X = "Feature Review #002";
const VIDEO_Y = "Feature Review #023";
const KITA_COMMENT = "This part is really cool!";

type RoleSpec = { permissions: string[]; folders: string[] | "all" };
type SeedVideo = { id: string; title: string; folderKey: string; latestRevisionNum: number | null };

async function bearerHeaders(request: APIRequestContext, user: { email: string; password: string }) {
    const signedIn = await request.post("/api/v1/auth/login/password", { data: user });
    expect(signedIn.ok()).toBe(true);

    return { Authorization: `Bearer ${(await signedIn.json()).token}` };
}

function adminHeaders(request: APIRequestContext) {
    return bearerHeaders(request, ADMIN);
}

async function findVideo(request: APIRequestContext, headers: Record<string, string>, title: string): Promise<SeedVideo> {
    const listed = await request.get("/api/v1/videos", { headers, params: { filterTree: title } });
    const video = (await listed.json() as SeedVideo[]).find((candidate) => candidate.title === title);

    if (!video) {
        throw new Error(`the seed has no video titled ${title}`);
    }

    return video;
}

async function createPerson(request: APIRequestContext, headers: Record<string, string>, label: string, roles: RoleSpec[]) {
    // A retry runs against the same seeded DB, so no name may collide with the first attempt.
    const run = `${Date.now().toString(36)}-${test.info().retry}`;
    const person = { email: `e2e-${label}-${run}@example.com`, password: "permission-pass" };
    const roleIds: string[] = [];

    for (const [position, role] of roles.entries()) {
        const created = await request.post("/api/v1/admin/roles", {
            headers,
            data: {
                name: `E2E ${label} ${position} ${run}`,
                permissions: role.permissions,
                allFolders: role.folders === "all",
                folders: role.folders === "all" ? [] : role.folders,
                exactFolders: [],
            },
        });
        expect(created.status()).toBe(200);
        roleIds.push((await created.json()).id);
    }

    const createdUser = await request.post("/api/v1/admin/create-user", {
        headers,
        data: { displayName: `E2E ${label} ${run}`, email: person.email, pass: person.password },
    });
    expect(createdUser.status()).toBe(200);

    // create-user gives the viewer role, which a person with no custom role keeps.
    if (roleIds.length === 0) {
        return person;
    }

    const users = await request.get("/api/v1/admin/users", { headers });
    const user = (await users.json() as { users: { id: string; email: string | null }[] }).users.find((candidate) => candidate.email === person.email);
    const assigned = await request.patch("/api/v1/admin/role-update", { headers, data: { userId: user?.id, roleIds } });
    expect(assigned.status()).toBe(200);

    return person;
}

async function login(page: Page, user: { email: string; password: string }) {
    await page.goto("/login");
    await page.getByRole("tab", { name: "Email & Password" }).click();
    await page.locator('input[type="email"]').fill(user.email);
    await page.locator('input[type="password"]').fill(user.password);
    await page.locator('input[type="password"]').press("Enter");
    await page.waitForURL(/\/video-review\/review\b/);
}

async function openVideo(page: Page, video: SeedVideo) {
    await page.goto(`/video-review/review/${video.id}`);
    await expect(page.getByRole("heading", { name: video.title })).toBeVisible();
}

function kitaComment(page: Page) {
    return page.locator('[data-slot="timeline-card"]', { hasText: KITA_COMMENT });
}

function reactionChip(page: Page) {
    return kitaComment(page).locator("button[aria-pressed]");
}

async function openCommentMenu(page: Page) {
    const card = kitaComment(page);
    await card.click();

    // The card's own click handling interferes with Radix opening the menu on pointerdown, so the keyboard opens it.
    await card.locator('[data-slot="dropdown-menu-trigger"]').focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Edit" })).toBeVisible();
}

test.describe("what a person may do on the open video", () => {
    test("a role that holds comments:manage in a folder offers Remove on another person's comment there and not on a video of another folder", async ({ page, request }) => {
        const headers = await adminHeaders(request);
        const inFolder = await findVideo(request, headers, VIDEO_X);
        const elsewhere = await findVideo(request, headers, VIDEO_Y);
        const person = await createPerson(request, headers, "folder-comments", [
            { permissions: ["videos:review"], folders: "all" },
            { permissions: ["videos:review", "comments:manage"], folders: [inFolder.folderKey] },
        ]);

        await login(page, person);

        await openVideo(page, inFolder);
        await openCommentMenu(page);
        await expect(page.getByRole("menuitem", { name: "Remove" })).toBeVisible();

        await openVideo(page, elsewhere);
        await openCommentMenu(page);
        await expect(page.getByRole("menuitem", { name: "Remove" })).toHaveCount(0);
    });

    test("a team role limited to a folder lets its holder react there and not on a video of another folder", async ({ page, request }) => {
        const headers = await adminHeaders(request);
        const inFolder = await findVideo(request, headers, VIDEO_X);
        const elsewhere = await findVideo(request, headers, VIDEO_Y);
        const person = await createPerson(request, headers, "folder-team", [
            { permissions: ["videos:review"], folders: "all" },
            { permissions: ["videos:review", "team:use"], folders: [inFolder.folderKey] },
        ]);

        await login(page, person);

        await openVideo(page, inFolder);
        await expect(reactionChip(page)).toBeEnabled();

        await openVideo(page, elsewhere);
        await expect(reactionChip(page)).toBeDisabled();
    });

    test("a manage role limited to a folder offers Add tag there and not on a video of another folder", async ({ page, request }) => {
        const headers = await adminHeaders(request);
        const inFolder = await findVideo(request, headers, VIDEO_X);
        const elsewhere = await findVideo(request, headers, VIDEO_Y);
        const person = await createPerson(request, headers, "folder-manage", [
            { permissions: ["videos:review"], folders: "all" },
            { permissions: ["videos:review", "videos:manage"], folders: [inFolder.folderKey] },
        ]);

        await login(page, person);

        await openVideo(page, inFolder);
        await expect(page.getByRole("button", { name: "Add tag" })).toBeVisible();

        await openVideo(page, elsewhere);
        // The tag row is drawn once the revision is loaded.
        await expect(page.getByText("Tags:")).toBeVisible();
        await expect(page.getByRole("button", { name: "Add tag" })).toHaveCount(0);
    });

    test("a viewer can react to another person's comment and is not offered Remove on it", async ({ page, request }) => {
        const headers = await adminHeaders(request);
        const video = await findVideo(request, headers, VIDEO_X);
        const person = await createPerson(request, headers, "viewer", []);

        await login(page, person);
        await openVideo(page, video);
        await expect(reactionChip(page)).toBeEnabled();

        await openCommentMenu(page);
        await expect(page.getByRole("menuitem", { name: "Remove" })).toHaveCount(0);
    });

    test("a person limited to a folder is shown the avatar of someone who commented on a video there", async ({ page, request }) => {
        const headers = await adminHeaders(request);
        const inFolder = await findVideo(request, headers, VIDEO_X);
        const author = await createPerson(request, headers, "avatar-author", []);
        const authorHeaders = await bearerHeaders(request, author);
        const onePixelPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

        const uploaded = await request.put("/api/v1/avatar/upload", {
            headers: authorHeaders,
            multipart: { file: { name: "avatar.png", mimeType: "image/png", buffer: onePixelPng } },
        });
        expect(uploaded.status()).toBe(200);

        const located = await request.get("/api/v1/avatar/local", { headers: authorHeaders, params: { email: author.email } });
        const { avatarUrl } = await located.json() as { avatarUrl: string };

        const commented = await request.post("/api/v1/comments", {
            headers: authorHeaders,
            data: {
                videoId: inFolder.id,
                videoRevNum: inFolder.latestRevisionNum,
                userName: "E2E avatar author",
                userEmail: author.email,
                comment: "A comment with an avatar",
                time: 1,
            },
        });
        expect(commented.status()).toBe(201);

        const person = await createPerson(request, headers, "avatar-reader", [
            { permissions: ["videos:review"], folders: [inFolder.folderKey] },
        ]);

        await login(page, person);

        const avatar = page.waitForResponse((response) => response.url().endsWith(avatarUrl));
        await openVideo(page, inFolder);

        expect((await avatar).status()).toBe(200);
    });
});

test.describe("what a person is offered outside a video", () => {
    test("a review-only role does not offer Chat search, which a viewer is offered", async ({ page, request, browser, baseURL }) => {
        const headers = await adminHeaders(request);
        const reviewer = await createPerson(request, headers, "review-only", [
            { permissions: ["videos:review"], folders: "all" },
        ]);
        const viewer = await createPerson(request, headers, "chat-viewer", []);

        await login(page, reviewer);
        await expect(page.locator('[data-slot="browse-tree"]')).toBeVisible();
        await expect(page.getByRole("button", { name: "Chat search" })).toHaveCount(0);

        const viewerContext = await browser.newContext({ baseURL });
        const viewerPage = await viewerContext.newPage();

        await login(viewerPage, viewer);
        await expect(viewerPage.getByRole("button", { name: "Chat search" })).toBeVisible();

        await viewerContext.close();
    });
});
