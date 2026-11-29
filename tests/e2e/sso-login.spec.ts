import { test, expect } from "@playwright/test";

// Seeded admin user (see prisma/seed/user.ts).
const ADMIN = { email: "Bocchi@example.com", password: "pass123" };

// The realm, client and user the compose `keycloak` service imports (see docker/keycloak/realm.json).
const KEYCLOAK = {
    issuer: "http://127.0.0.1:8081/realms/videoreview",
    clientId: "videoreview",
    clientSecret: "videoreview-secret",
    username: "test",
    password: "test",
    email: "test@example.com",
};

async function apiToken(request: import("@playwright/test").APIRequestContext) {
    return (await (await request.post("/api/v1/auth/login/password", { data: ADMIN })).json()).token as string;
}

async function keycloakIsUp() {
    let up = false;

    try {
        const res = await fetch(`${KEYCLOAK.issuer}/.well-known/openid-configuration`);
        up = res.ok;
    } catch {
        // An unreachable identity provider counts as down.
    }

    // The case is skipped while Keycloak is down; CI sets this so that it fails instead.
    if (!up && process.env.SSO_TESTS_REQUIRED === "1") {
        throw new Error(`Keycloak is not reachable at ${KEYCLOAK.issuer} and SSO_TESTS_REQUIRED is set`);
    }

    return up;
}

test.describe("SSO login", () => {
    // Dropping the secret takes the SSO tab off the login screen again for the specs that run later.
    test.afterEach(async ({ request }) => {
        await request.delete("/api/v1/admin/settings/oidc", { headers: { Authorization: `Bearer ${await apiToken(request)}` } });
    });

    test("signing in at the identity provider lands on the review screen as that user", async ({ page, request }) => {
        test.skip(!await keycloakIsUp(), "Keycloak is not running (docker compose --profile keycloak up -d keycloak)");

        // A saved secret locks the connection, so a retry starts from an unlocked one.
        const headers = { Authorization: `Bearer ${await apiToken(request)}` };
        await request.delete("/api/v1/admin/settings/oidc", { headers });
        const saved = await request.put("/api/v1/admin/settings/oidc", {
            headers,
            data: { issuer: KEYCLOAK.issuer, clientId: KEYCLOAK.clientId, clientSecret: KEYCLOAK.clientSecret },
        });
        expect(saved.status()).toBe(200);

        await page.goto("/login");
        await page.getByRole("tab", { name: "SSO" }).click();
        await page.getByRole("button", { name: "Sign in with SSO" }).click();

        await page.locator("#username").fill(KEYCLOAK.username);
        await page.locator("#password").fill(KEYCLOAK.password);
        await page.locator("#password").press("Enter");

        await page.waitForURL(/\/video-review\/review\b/);
        await expect(page.getByText("Video list")).toBeVisible();

        const session = await page.request.get("/api/v1/auth/session");
        expect(session.status()).toBe(200);
        expect(await session.json()).toMatchObject({ email: KEYCLOAK.email, provider: "oidc" });
    });
});
