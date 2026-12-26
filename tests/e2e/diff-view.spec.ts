import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { addComment, FIXTURE_FPS, setFps, uploadVideo } from "./upload-video";

// Seeded admin user (see prisma/seed/user.ts).
const ADMIN = { email: "Bocchi@example.com", password: "pass123" };

const VIDEO = path.join(process.cwd(), "tests/fixtures/preview.mp4");

async function loginAsAdmin(page: Page) {
    await page.goto("/login");
    await page.getByRole("tab", { name: "Email & Password" }).click();
    await page.locator('input[type="email"]').fill(ADMIN.email);
    await page.locator('input[type="password"]').fill(ADMIN.password);
    await page.locator('input[type="password"]').press("Enter");
    await page.waitForURL(/\/video-review\/review\b/);
}

// Uploading the same title into the same folder again adds a revision to that video.
async function upload(page: Page, title: string, folderKey: string) {
    await page.getByRole("button", { name: "Upload video" }).click();
    const dialog = page.getByRole("dialog", { name: "Upload video" });
    await dialog.locator('input[type="file"]').setInputFiles({
        name: `${title}.mp4`,
        mimeType: "video/mp4",
        buffer: fs.readFileSync(VIDEO),
    });
    await dialog.getByRole("combobox", { name: "Folder", exact: true }).click();
    await page.getByPlaceholder("Folder key", { exact: false }).fill(folderKey);
    await page.getByRole("option", { name: folderKey }).click();
    await dialog.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
}

test.describe("revision diff-view", () => {
    test("Compare on the review page opens both revisions side by side", async ({ page }) => {
        const title = `e2e-diff-${Date.now()}`;
        const folderKey = "e2e-diff";

        await loginAsAdmin(page);
        await upload(page, title, folderKey);
        await upload(page, title, folderKey);

        await page.getByRole("button", { name: "Compare" }).click();

        await page.waitForURL(/\/video-review\/diff\/[^?]+\?left=1&right=2/);
        const videos = page.locator("video");
        await expect(videos).toHaveCount(2);
        await expect(page.getByRole("combobox", { name: "Left revision" })).toContainText("rev_1");
        await expect(page.getByRole("combobox", { name: "Right revision" })).toContainText("rev_2");
    });

    test("the arrow keys step one frame, Space plays and pauses, and up and down go through both sides' comments", async ({ page, request }) => {
        const title = `e2e-diff-keys-${Date.now()}`;
        const videoId = await uploadVideo(request, title);
        await uploadVideo(request, title);
        await setFps(videoId, FIXTURE_FPS);
        await addComment(request, videoId, 1, 4);
        await addComment(request, videoId, 2, 12);

        await loginAsAdmin(page);
        await page.goto(`/video-review/diff/${videoId}`);
        const videos = page.locator("video");
        await expect(videos).toHaveCount(2);
        for (const video of await videos.all()) {
            await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
        }
        const times = () => videos.evaluateAll((vs: HTMLVideoElement[]) => vs.map((v) => v.currentTime));
        const bothAt = (time: number) => [expect.closeTo(time, 3), expect.closeTo(time, 3)];

        await page.keyboard.press("ArrowRight");
        await expect.poll(times).toEqual(bothAt(0.15));
        await page.keyboard.press("ArrowLeft");
        await expect.poll(times).toEqual(bothAt(0.05));

        await page.keyboard.press(" ");
        await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
        await page.keyboard.press(" ");
        await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();

        await page.keyboard.press("ArrowDown");
        await expect.poll(times).toEqual(bothAt(4));
        await page.keyboard.press("ArrowDown");
        await expect.poll(times).toEqual(bothAt(12));
        await page.keyboard.press("ArrowUp");
        await expect.poll(times).toEqual(bothAt(4));

        const wipe = page.getByRole("tab", { name: "Wipe" });
        await wipe.click();
        await page.keyboard.press("ArrowRight");
        await expect.poll(times).toEqual(bothAt(4.15));
        await expect(wipe).toHaveAttribute("aria-selected", "true");

        await wipe.focus();
        await page.keyboard.press("ArrowRight");
        await expect(page.getByRole("tab", { name: "Overlay" })).toHaveAttribute("aria-selected", "true");
        expect(await times()).toEqual(bothAt(4.15));
    });

    test("the time readout in Compare follows a jump to a comment with the down arrow, paused and while playing", async ({ page, request }) => {
        const title = `e2e-diff-readout-${Date.now()}`;
        const videoId = await uploadVideo(request, title);
        await uploadVideo(request, title);
        await addComment(request, videoId, 1, 4);
        await addComment(request, videoId, 2, 12);

        await loginAsAdmin(page);
        await page.goto(`/video-review/diff/${videoId}`);
        const videos = page.locator("video");
        await expect(videos).toHaveCount(2);
        for (const video of await videos.all()) {
            await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
        }
        await expect(page.getByText("00:00 / 00:30", { exact: true })).toBeVisible();
        await expect(page.getByText("at 4")).toBeVisible();

        await page.keyboard.press("ArrowDown");
        await expect(page.getByText("00:04 / 00:30", { exact: true })).toBeVisible();

        await page.keyboard.press(" ");
        await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
        // Once really playing: a jump before the element's play event would still be a paused jump.
        await expect.poll(() => videos.first().evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(4.2);

        await page.keyboard.press("ArrowDown");
        await expect(page.getByText(/^00:1[3-9] \/ 00:30$/)).toBeVisible();
    });
});
