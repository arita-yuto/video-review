import { test, expect } from "@playwright/test";

// Seeded admin user (see prisma/seed/user.ts).
const USER = { email: "Bocchi@example.com", password: "pass123" };

const BROWSE = '[data-slot="browse-tree"]';
const ORGANIZE = '[data-slot="organize-tree"]';

async function login(page: import("@playwright/test").Page) {
    await page.goto("/login");
    // The tabs only switch once the page is interactive.
    await page.waitForLoadState("networkidle");
    await page.getByRole("tab", { name: "Email & Password" }).click();
    await page.locator('input[type="email"]').fill(USER.email);
    await page.locator('input[type="password"]').fill(USER.password);
    await page.locator('input[type="password"]').press("Enter");
    await page.waitForURL(/\/video-review\/review\b/);
}

test.describe("organizing folders", () => {
    test("a folder made while organizing stays, empty, until it is deleted", async ({ page }) => {
        const name = `e2e-empty-${Date.now()}`;
        await login(page);

        await page.getByTitle("Organize").click();
        const top = page.locator(`${ORGANIZE} li`, { hasText: "Top" }).first();
        await top.hover();
        await top.getByTitle("New folder").click();
        await page.locator(`${ORGANIZE} input`).fill(name);
        await page.locator(`${ORGANIZE} input`).press("Enter");
        await expect(page.locator(ORGANIZE).getByRole("button", { name })).toBeVisible();

        await page.getByRole("button", { name: "Done" }).click();
        await expect(page.locator(BROWSE).getByRole("button", { name })).toBeVisible();

        // It is on the server, not only in this page.
        await page.reload();
        await expect(page.locator(BROWSE).getByRole("button", { name })).toBeVisible();

        await page.getByTitle("Organize").click();
        const folder = page.locator(ORGANIZE).getByRole("button", { name });
        await folder.hover();
        await folder.locator("xpath=..").getByTitle("Delete folder").click();
        await page.getByRole("dialog").getByRole("button", { name: "Delete folder" }).click();
        await expect(page.locator(ORGANIZE).getByRole("button", { name })).toHaveCount(0);

        await page.getByRole("button", { name: "Done" }).click();
        await expect(page.locator(BROWSE).getByRole("button", { name })).toHaveCount(0);
    });
});
