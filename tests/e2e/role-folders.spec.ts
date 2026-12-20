import { test, expect } from "@playwright/test";

// Seeded admin user (see prisma/seed/user.ts).
const ADMIN = { email: "Bocchi@example.com", password: "pass123" };

// The demo seed puts video #002 of a batch in 02_core_loop and #003 in 03_battle.
const FOLDER = "02_core_loop";
const VIDEO_IN_FOLDER = "Feature Review #002";
const VIDEO_ELSEWHERE = "Feature Review #003";

async function login(page: import("@playwright/test").Page, email: string, password: string) {
    await page.goto("/login");
    await page.getByRole("tab", { name: "Email & Password" }).click();
    await page.locator('input[type="email"]').fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.locator('input[type="password"]').press("Enter");
    await page.waitForURL(/\/video-review\/review\b/);
    await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
}

async function openSettings(page: import("@playwright/test").Page) {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const menu = page.getByRole("menu");
    // The items appear once the menu's own auth check resolves.
    await expect(menu.getByRole("menuitem", { name: "Log out" })).toBeVisible();
    return menu;
}

test.describe("folder-limited roles", () => {
    test("a person with a folder-limited role sees only that folder's videos", async ({ page }) => {
        // A retry runs against the same seeded DB, so no name may collide with the first attempt.
        const run = `${Date.now().toString(36)}-${test.info().retry}`;
        const roleName = `E2E Folder ${run}`;
        const person = { name: `E2E Limited ${run}`, email: `e2e-limited-${run}@example.com`, password: "limited-pass" };

        await login(page, ADMIN.email, ADMIN.password);
        const adminMenu = await openSettings(page);
        await adminMenu.getByRole("menuitem", { name: "Administration" }).click();
        const dialog = page.getByRole("dialog", { name: "Administration" });

        await dialog.getByRole("tab", { name: "Roles" }).click();
        await dialog.getByRole("button", { name: "New role" }).click();
        const created = page.waitForResponse(r => r.url().endsWith("/admin/roles") && r.request().method() === "POST");
        await dialog.getByRole("textbox", { name: "Role name" }).last().fill(roleName);
        await dialog.getByRole("textbox", { name: "Role name" }).last().press("Enter");
        expect((await created).status()).toBe(200);

        await dialog.getByRole("button", { name: `Edit folders of ${roleName}` }).click();
        const folders = page.getByRole("dialog", { name: "Access folders" });
        await folders.getByRole("switch", { name: "All folders" }).click();
        await folders.getByRole("checkbox", { name: FOLDER, exact: true }).click();
        const limited = page.waitForResponse(r => r.url().includes("/admin/roles/") && r.request().method() === "PATCH");
        await folders.getByRole("button", { name: "OK" }).click();
        expect((await limited).status()).toBe(200);

        await dialog.getByRole("tab", { name: "Users" }).click();
        await dialog.getByLabel("Display name").fill(person.name);
        await dialog.getByRole("textbox", { name: "Email", exact: true }).fill(person.email);
        await dialog.getByLabel("Password", { exact: true }).fill(person.password);
        await dialog.getByRole("button", { name: "Create" }).click();

        const roles = dialog.getByRole("row", { name: person.email }).getByRole("button", { name: `Roles of ${person.name}` });
        await roles.click();

        // A person keeps at least one role, so the new role is ticked before Viewer is unticked.
        for (const option of [roleName, "Viewer"]) {
            const updated = page.waitForResponse(r => r.url().endsWith("/admin/role-update"));
            await page.getByRole("menuitemcheckbox", { name: option }).click();
            expect((await updated).status()).toBe(200);
        }

        // The menu stays open after a tick and hides the dialog from role queries.
        await page.keyboard.press("Escape");
        await expect(roles).toHaveText(roleName);
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);

        const menu = await openSettings(page);
        await menu.getByRole("menuitem", { name: "Log out" }).click();
        await page.waitForURL(/\/login\b/);

        await login(page, person.email, person.password);

        const tree = page.locator('[data-slot="browse-tree"]');
        const closed = tree.locator('[aria-expanded="false"]');
        await expect(closed.first()).toBeVisible();

        while (await closed.count() > 0) {
            await closed.first().click();
        }

        await expect(tree.getByText(VIDEO_IN_FOLDER)).toBeVisible();
        await expect(tree.getByText(VIDEO_ELSEWHERE)).toHaveCount(0);
    });
});
