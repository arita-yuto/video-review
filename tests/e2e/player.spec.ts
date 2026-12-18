import { test, expect } from "@playwright/test";
import { addComment, FIXTURE_FPS, setFps, uploadVideo } from "./upload-video";

// Seeded admin user (see prisma/seed/user.ts).
const USER = { email: "Bocchi@example.com", password: "pass123" };
const STAGE = '[data-slot="video-stage"]';

async function login(page: import("@playwright/test").Page) {
    await page.goto("/login");
    await page.getByRole("tab", { name: "Email & Password" }).click();
    await page.locator('input[type="email"]').fill(USER.email);
    await page.locator('input[type="password"]').fill(USER.password);
    await page.locator('input[type="password"]').press("Enter");
    await page.waitForURL(/\/video-review\/review\b/);
}

// The seed ships no media bytes; the player still shows the controls, the stage and a 16:9 box
// for the video.
async function openFirstVideo(page: import("@playwright/test").Page) {
    // The thumbnail panel shows only the videos in folders open in the sidebar.
    const closed = page.locator('[data-slot="browse-tree"] [aria-expanded="false"]');
    await expect(closed.first()).toBeVisible();
    while (await closed.count() > 0) {
        await closed.first().click();
    }
    await page.locator('[data-slot="thumbnails-toggle"]').click();
    await page.locator('[data-slot="thumbnails-panel"]').getByRole("button", { name: /Archived Playtest/ }).first().click();
    await expect(page.getByRole("button", { name: "Fullscreen" })).toBeVisible();
}

async function openUploaded(page: import("@playwright/test").Page, videoId: string) {
    await page.goto(`/video-review/review/${videoId}`);
    const video = page.locator(`${STAGE} video`);
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
    return video;
}

test.describe("player", () => {
    test.beforeEach(async ({ page }) => {
        await login(page);
        await openFirstVideo(page);
    });

    test("dropdowns open inside the fullscreen player", async ({ page }) => {
        await page.getByRole("button", { name: "Fullscreen" }).click();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);

        await page.getByRole("button", { name: "Playback settings" }).click();
        await page.getByRole("combobox", { name: "Playback rate" }).click();
        const listbox = page.getByRole("listbox");
        await expect(listbox).toBeVisible();
        // Only the fullscreen element's subtree is shown, so a list portalled to body would be unseen.
        expect(await listbox.evaluate((el) => document.fullscreenElement!.contains(el))).toBe(true);
    });

    test("clicking beside the picture plays and pauses", async ({ page }) => {
        const stage = (await page.locator(STAGE).boundingBox())!;
        const video = (await page.locator(`${STAGE} video`).boundingBox())!;
        // A point in the black bar: left of the picture when the stage is wider, above it otherwise.
        const bar = stage.width - video.width > stage.height - video.height
            ? { x: stage.x + (stage.width - video.width) / 4, y: stage.y + stage.height / 2 }
            : { x: stage.x + stage.width / 2, y: stage.y + (stage.height - video.height) / 4 };

        expect(await page.evaluate((p) => document.elementFromPoint(p.x, p.y)?.getAttribute("data-slot"), bar)).toBe("video-stage");

        await page.mouse.click(bar.x, bar.y);
        await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();

        await page.mouse.click(bar.x, bar.y);
        await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
    });

    test("switching revision while playing pauses at the same position", async ({ page, request }) => {
        const title = `e2e-revision-${Date.now()}`;
        const videoId = await uploadVideo(request, title);
        await uploadVideo(request, title);
        await page.goto(`/video-review/review/${videoId}`);
        const video = page.locator(`${STAGE} video`);

        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(1);
        const before = await video.evaluate((v: HTMLVideoElement) => v.currentSrc);

        const picker = page.getByRole("combobox").filter({ hasText: /^rev_/ });
        const current = await picker.textContent();
        await picker.click();
        await page.getByRole("option").filter({ hasNotText: current ?? "" }).click();

        await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentSrc)).not.toBe(before);
        await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
        await expect.poll(() => video.evaluate((v: HTMLVideoElement) => ({ paused: v.paused, kept: v.currentTime > 1 }))).toEqual({ paused: true, kept: true });
    });

    test("a reload comes back at the time the video was at", async ({ page, request }) => {
        const videoId = await uploadVideo(request, `e2e-reload-${Date.now()}`);
        await page.goto(`/video-review/review/${videoId}`);
        const video = page.locator(`${STAGE} video`);

        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(1);

        await page.reload();

        await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.5);
    });

    test("a link to a comment opens the video at that comment's time", async ({ page, request }) => {
        const commentTime = 12;
        const videoId = await uploadVideo(request, `e2e-comment-link-${Date.now()}`);

        const signedIn = await request.post("/api/v1/auth/login/password", { data: USER });
        const auth = { Authorization: `Bearer ${(await signedIn.json()).token}` };
        const uploaded = await request.get(`/api/v1/videos/${videoId}`, { headers: auth });
        const { revisions } = await uploaded.json() as { revisions: { revision: number }[] };

        const created = await request.post("/api/v1/comments", {
            headers: auth,
            data: {
                videoId,
                videoRevNum: revisions[0].revision,
                userName: "Bocchi",
                userEmail: USER.email,
                comment: "look at this moment",
                time: commentTime,
            },
        });
        expect(created.status()).toBe(201);
        const { id: commentId } = await created.json() as { id: string };

        await page.goto(`/video-review/review/${videoId}?comment=${commentId}`);
        const video = page.locator(`${STAGE} video`);

        await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(commentTime, 1);
    });

    test("the arrow keys step one frame and Space plays and pauses", async ({ page, request }) => {
        const videoId = await uploadVideo(request, `e2e-frame-step-${Date.now()}`);
        await setFps(videoId, FIXTURE_FPS);
        const video = await openUploaded(page, videoId);
        const time = () => video.evaluate((v: HTMLVideoElement) => v.currentTime);

        await page.keyboard.press("ArrowRight");
        await expect.poll(time).toBeCloseTo(0.15, 3);
        await page.keyboard.press("ArrowRight");
        await expect.poll(time).toBeCloseTo(0.25, 3);
        await page.keyboard.press("ArrowLeft");
        await expect.poll(time).toBeCloseTo(0.15, 3);

        await page.keyboard.press(" ");
        await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
        await page.keyboard.press("ArrowRight");
        await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
        await page.keyboard.press(" ");
        await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
        await page.keyboard.press(" ");
        await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
    });

    test("the arrow keys and Space stay with a text field", async ({ page, request }) => {
        const videoId = await uploadVideo(request, `e2e-frame-step-field-${Date.now()}`);
        await setFps(videoId, FIXTURE_FPS);
        const video = await openUploaded(page, videoId);

        await page.evaluate(() => {
            const input = document.createElement("input");
            input.dataset.testid = "probe-field";
            document.body.append(input);
            input.focus();
        });
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press(" ");

        await expect(page.locator('[data-testid="probe-field"]')).toHaveValue(" ");
        await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
        expect(await video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBe(0);
    });

    test("the keys do nothing while a dialog is open", async ({ page, request }) => {
        const videoId = await uploadVideo(request, `e2e-frame-step-dialog-${Date.now()}`);
        await setFps(videoId, FIXTURE_FPS);
        const video = await openUploaded(page, videoId);
        const time = () => video.evaluate((v: HTMLVideoElement) => v.currentTime);

        await page.getByRole("button", { name: "Upload video" }).click();
        await expect(page.getByRole("dialog")).toBeVisible();
        // Off the dialog's own fields, which keep their keys anyway.
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press(" ");

        expect(await time()).toBe(0);
        expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);

        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toBeHidden();
        await page.keyboard.press("ArrowRight");
        await expect.poll(time).toBeCloseTo(0.15, 3);
    });

    test("the arrow keys step frames after a side panel tab is clicked", async ({ page, request }) => {
        const videoId = await uploadVideo(request, `e2e-frame-step-tab-${Date.now()}`);
        await setFps(videoId, FIXTURE_FPS);
        const video = await openUploaded(page, videoId);

        await page.getByRole("tab", { name: "Events" }).click();
        await page.keyboard.press("ArrowRight");

        await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(0.15, 3);
        await expect(page.getByRole("tab", { name: "Events" })).toHaveAttribute("aria-selected", "true");
    });

    test("the arrow keys step one frame and pause with the seek bar focused", async ({ page, request }) => {
        const videoId = await uploadVideo(request, `e2e-frame-step-seek-bar-${Date.now()}`);
        await setFps(videoId, FIXTURE_FPS);
        const video = await openUploaded(page, videoId);
        const time = () => video.evaluate((v: HTMLVideoElement) => v.currentTime);

        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect.poll(time).toBeGreaterThan(1);
        await page.locator('[data-slot="seek-bar"] [role="slider"]').focus();

        await page.keyboard.press("ArrowRight");
        await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
        const stepped = await time();
        expect((stepped * FIXTURE_FPS) % 1).toBeCloseTo(0.5, 3);

        await page.keyboard.press("ArrowLeft");
        await expect.poll(time).toBeCloseTo(stepped - 1 / FIXTURE_FPS, 3);

        await page.keyboard.press(" ");
        await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
        await expect.poll(time).toBeGreaterThan(stepped + 0.2);
        await page.keyboard.press(" ");
        await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
    });

    test("the up and down keys go to the previous and next comment, on the seek bar too", async ({ page, request }) => {
        const videoId = await uploadVideo(request, `e2e-comment-keys-${Date.now()}`);
        for (const time of [4, 12]) {
            await addComment(request, videoId, 1, time);
        }

        const video = await openUploaded(page, videoId);
        const time = () => video.evaluate((v: HTMLVideoElement) => v.currentTime);

        await page.keyboard.press("ArrowDown");
        await expect.poll(time).toBeCloseTo(4, 3);
        await page.keyboard.press("ArrowDown");
        await expect.poll(time).toBeCloseTo(12, 3);
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("ArrowUp");
        await expect.poll(time).toBeCloseTo(4, 3);

        await page.getByRole("button", { name: "Play", exact: true }).click();
        // Once really playing: a pause before the element's play event would be undone by it.
        await expect.poll(time).toBeGreaterThan(4.2);
        await page.locator('[data-slot="seek-bar"] [role="slider"]').focus();

        await page.keyboard.press("ArrowDown");
        await expect.poll(time).toBeGreaterThanOrEqual(12);
        await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
        await expect.poll(time).toBeGreaterThan(12.2);

        await page.keyboard.press("ArrowUp");
        await expect.poll(time).toBeLessThan(6);
        expect(await time()).toBeGreaterThanOrEqual(4);
        await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    });

    test("a video opened before its frame rate was saved steps without a reload", async ({ page, request }) => {
        const videoId = await uploadVideo(request, `e2e-frame-step-late-${Date.now()}`);
        await setFps(videoId, null);
        const video = await openUploaded(page, videoId);

        await setFps(videoId, FIXTURE_FPS);
        await page.keyboard.press("ArrowRight");

        await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(0.15, 3);
    });

    test("switching to another video keeps the same video element", async ({ page }) => {
        const heading = page.getByRole("heading", { level: 2 });
        const firstTitle = (await heading.textContent())!;
        await page.locator(`${STAGE} video`).evaluate((v: HTMLVideoElement) => {
            v.dataset.kept = "1";
        });

        await page.locator('[data-slot="thumbnails-toggle"]').click();
        const card = page.locator('[data-slot="thumbnails-panel"]').getByRole("button", { name: /Archived Playtest/ }).nth(1);
        const title = (await card.getAttribute("aria-label"))!;
        expect(firstTitle).not.toContain(title);
        await card.click();

        await expect(heading).toContainText(title);
        await expect(page.locator(`${STAGE} video[data-kept="1"]`)).toHaveCount(1);
    });

    test("opening a video that does not exist reports the error instead of loading forever", async ({ page }) => {
        await page.goto("/video-review/review/00000000-0000-4000-8000-000000000000");

        await expect(page.locator("[data-sonner-toast]")).toBeVisible();
        await expect(page.getByText("Videos Syncing...")).not.toBeVisible();
    });
});
