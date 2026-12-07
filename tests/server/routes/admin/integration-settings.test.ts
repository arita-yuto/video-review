import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { OpenAPIHono } from "@hono/zod-openapi";

// Both tables live in memory, and the real settings modules and encryption run against them.
const db = vi.hoisted(() => ({
    settings: new Map<string, unknown>(),
    secrets: new Map<string, string>(),
}));

const envMock = vi.hoisted(() => ({
    JIRA_BASE_URL: "https://env.example.com" as string | undefined,
    JIRA_API_TOKEN: undefined as string | undefined,
    JIRA_PROJECT: undefined as string | undefined,
    JIRA_ASSIGNEE_USER: undefined as string | undefined,
}));

const authorizeMock = vi.hoisted(() => vi.fn());
const sendMailMock = vi.hoisted(() => vi.fn(async () => ({})));
const slackMock = vi.hoisted(() => ({
    authTest: vi.fn(),
    getUploadURLExternal: vi.fn(),
    postMessage: vi.fn(),
    completeUploadExternal: vi.fn(),
}));

type Where = { where: { key: string } };

vi.mock("@/server/lib/env", () => ({ env: envMock }));
vi.mock("@/server/lib/token", () => ({ authorize: authorizeMock }));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: sendMailMock }) } }));
vi.mock("@slack/web-api", () => ({
    WebClient: class {
        auth = { test: slackMock.authTest };
        files = { getUploadURLExternal: slackMock.getUploadURLExternal, completeUploadExternal: slackMock.completeUploadExternal };
        chat = { postMessage: slackMock.postMessage };
    },
}));
vi.mock("@/server/lib/db", () => ({
    prisma: {
        systemSetting: {
            findUnique: vi.fn(async ({ where }: Where) =>
                db.settings.has(where.key) ? { key: where.key, value: db.settings.get(where.key) } : null),
            upsert: vi.fn(async ({ where, update }: Where & { update: { value: unknown } }) => {
                db.settings.set(where.key, update.value);
            }),
            deleteMany: vi.fn(async ({ where }: Where) => {
                db.settings.delete(where.key);
            }),
        },
        systemSecret: {
            findUnique: vi.fn(async ({ where }: Where) =>
                db.secrets.has(where.key) ? { key: where.key, valueHash: db.secrets.get(where.key) } : null),
            upsert: vi.fn(async ({ where, update }: Where & { update: { valueHash: string } }) => {
                db.secrets.set(where.key, update.valueHash);
            }),
            deleteMany: vi.fn(async ({ where }: Where) => {
                db.secrets.delete(where.key);
            }),
            count: vi.fn(async ({ where }: Where) => (db.secrets.has(where.key) ? 1 : 0)),
        },
    },
}));

const TOKEN = "jira-token-abc123";

let app: OpenAPIHono;
let ServerError: typeof import("@/server/lib/server-error").ServerError;
let workDir: string;
let getJiraConfig: typeof import("@/server/lib/integrations/jira").getJiraConfig;

function testAndSave(body: object, name = "jira") {
    return app.request(`/settings/${name}/test-and-save`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    });
}

function put(body: object) {
    return app.request("/settings/jira", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    });
}

// Jira stands in for the shared rules (store and router); Email and SSO have their own cases because their tests call out.
describe("admin integration settings", () => {
    beforeEach(async () => {
        db.settings.clear();
        db.secrets.clear();
        envMock.JIRA_API_TOKEN = undefined;
        authorizeMock.mockReset().mockResolvedValue({ type: "jwt" });

        // The encryption key file is created under the working directory, so point that at a scratch folder.
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), "jira-settings-"));
        vi.spyOn(process, "cwd").mockReturnValue(workDir);

        // Re-imported per test so the settings caches and the key file path start fresh.
        vi.resetModules();
        const { settingsRouter } = await import("@/server/routes/admin/settings");
        // Taken from the same fresh module graph, so the error handler recognises the errors the routes throw.
        const serverError = await import("@/server/lib/server-error");
        ServerError = serverError.ServerError;
        ({ getJiraConfig } = await import("@/server/lib/integrations/jira"));
        app = new OpenAPIHono().route("/settings", settingsRouter);
        app.onError(serverError.handleServerError);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        fs.rmSync(workDir, { recursive: true, force: true });
    });

    it("never sends the saved token back", async () => {
        await put({ token: TOKEN });

        const res = await app.request("/settings/jira");

        expect(res.status).toBe(200);
        const body = await res.text();
        expect(body).not.toContain(TOKEN);
        expect(JSON.parse(body).token).toEqual({ kind: "secret", configured: true, source: "saved" });
    });

    it("stores the token encrypted", async () => {
        await put({ token: TOKEN });

        expect(db.secrets.get("jira.token")).toBeDefined();
        expect(db.secrets.get("jira.token")).not.toContain(TOKEN);
        expect((await getJiraConfig()).token).toBe(TOKEN);
    });

    it("keeps the saved token when a save leaves it out", async () => {
        await put({ baseUrl: "https://saved.example.com", token: TOKEN });

        const res = await put({ project: "VR" });

        expect(res.status).toBe(200);
        expect(await getJiraConfig()).toMatchObject({ token: TOKEN, project: "VR" });
    });

    it("locks the url while a token is saved, even when a token comes with it", async () => {
        await put({ baseUrl: "https://saved.example.com", token: TOKEN });

        const res = await put({ baseUrl: "https://elsewhere.example.com", token: "another-token" });

        expect(res.status).toBe(400);
        expect((await getJiraConfig()).baseUrl).toBe("https://saved.example.com");
    });

    it("clears only the saved token on reset, and never falls back to the env token for the saved url", async () => {
        envMock.JIRA_API_TOKEN = "env-token";
        await put({ baseUrl: "https://saved.example.com", token: TOKEN, project: "VR" });

        const res = await app.request("/settings/jira", { method: "DELETE" });

        expect(res.status).toBe(200);
        expect(await getJiraConfig()).toMatchObject({ baseUrl: "https://saved.example.com", token: undefined, project: "VR" });
    });

    it("refuses anyone but an admin", async () => {
        authorizeMock.mockRejectedValue(new ServerError("forbidden", 403));

        expect((await app.request("/settings/jira")).status).toBe(403);
        expect((await put({ token: TOKEN })).status).toBe(403);
        expect(db.secrets.size).toBe(0);
    });

    it("saves nothing when the test fails", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("unreachable"); }));

        const res = await testAndSave({ baseUrl: "https://new.example.com", token: TOKEN, project: "VR" });

        expect((await res.json()).result.ok).toBe(false);
        expect(db.settings.size).toBe(0);
        expect(db.secrets.size).toBe(0);
    });

    it("tests the entered values, then saves them once the test passes", async () => {
        const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ issueTypes: [{ name: "Task" }] }) }));
        vi.stubGlobal("fetch", fetchMock);

        const res = await testAndSave({ baseUrl: "https://new.example.com", token: TOKEN, project: "VR", issueTypeTask: "Task" });

        expect((await res.json()).result.ok).toBe(true);
        expect(fetchMock).toHaveBeenCalledWith(
            "https://new.example.com/rest/api/2/project/VR",
            expect.objectContaining({ headers: expect.objectContaining({ Authorization: `Bearer ${TOKEN}` }) }),
        );
        expect(await getJiraConfig()).toMatchObject({
            baseUrl: "https://new.example.com",
            token: TOKEN,
            project: "VR",
            issueTypeTask: "Task",
        });
    });

    it("sends the email test to the entered address, then saves", async () => {
        const res = await app.request("/settings/email/test-and-save", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ enable: "true", host: "relay.example", port: "25", from: "noreply@example.com", testTo: "admin@example.com" }),
        });

        expect((await res.json()).result.ok).toBe(true);
        expect(sendMailMock).toHaveBeenCalledWith(expect.objectContaining({ to: "admin@example.com", from: "noreply@example.com" }));
        expect(db.settings.get("email.host")).toBe("relay.example");
    });

    describe("slack", () => {
        const SLACK_TOKEN = "xoxb-test-token";

        beforeEach(() => {
            slackMock.authTest.mockReset().mockResolvedValue({ ok: true, team: "studio" });
            slackMock.getUploadURLExternal.mockReset().mockResolvedValue({ ok: true, upload_url: "https://files.slack.example/upload", file_id: "F1" });
            slackMock.postMessage.mockReset().mockResolvedValue({ ok: true, ts: "1700000000.000100", channel: "C123" });
            slackMock.completeUploadExternal.mockReset().mockResolvedValue({ ok: true });
            vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200 })));
        });

        it("posts a test message with a file to the entered channel, then saves", async () => {
            const res = await testAndSave({ token: SLACK_TOKEN, channel: "C123" }, "slack");

            expect((await res.json()).result).toEqual({ ok: true, team: "studio" });
            expect(slackMock.postMessage).toHaveBeenCalledWith(expect.objectContaining({ channel: "C123" }));
            expect(slackMock.completeUploadExternal).toHaveBeenCalledWith(expect.objectContaining({ channel_id: "C123" }));
            expect(db.settings.get("slack.channel")).toBe("C123");
            expect(db.secrets.get("slack.token")).toBeDefined();
        });

        it("saves nothing when the channel refuses the post, and says what to do", async () => {
            slackMock.postMessage.mockRejectedValue(Object.assign(new Error("not_in_channel"), { data: { error: "not_in_channel" } }));

            const res = await testAndSave({ token: SLACK_TOKEN, channel: "C123" }, "slack");

            const { result } = await res.json();
            expect(result.ok).toBe(false);
            expect(result.error).toContain("invite the Slack app to the channel");
            expect(db.settings.size).toBe(0);
            expect(db.secrets.has("slack.token")).toBe(false);
        });

        it("names the scope the Slack app lacks", async () => {
            slackMock.getUploadURLExternal.mockRejectedValue(Object.assign(new Error("missing_scope"), { data: { error: "missing_scope", needed: "files:write" } }));

            const res = await testAndSave({ token: SLACK_TOKEN, channel: "C123" }, "slack");

            expect((await res.json()).result.error).toContain("files:write");
            expect(slackMock.postMessage).not.toHaveBeenCalled();
        });

        it("saves a token without a channel after checking the token alone", async () => {
            const res = await testAndSave({ token: SLACK_TOKEN }, "slack");

            expect((await res.json()).result.ok).toBe(true);
            expect(slackMock.postMessage).not.toHaveBeenCalled();
            expect(db.secrets.get("slack.token")).toBeDefined();
        });

        it("checks the connection dot without posting again", async () => {
            await testAndSave({ token: SLACK_TOKEN, channel: "C123" }, "slack");
            slackMock.postMessage.mockClear();

            const res = await app.request("/settings/slack/status");

            expect(await res.json()).toEqual({ configured: true, ok: true });
            expect(slackMock.postMessage).not.toHaveBeenCalled();
        });
    });

    it("never sends the env token to a url sent in Test & save", async () => {
        envMock.JIRA_API_TOKEN = "env-token";
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);

        const res = await testAndSave({ baseUrl: "https://attacker.example", project: "VR" });

        expect((await res.json()).result.ok).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("tests Jira Cloud with the account email and the token as Basic, then saves both", async () => {
        const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ issueTypes: [] }) }));
        vi.stubGlobal("fetch", fetchMock);

        const res = await testAndSave({ deployment: "cloud", baseUrl: "https://example.atlassian.net", email: "bot@example.com", token: TOKEN, project: "VR" });

        expect((await res.json()).result.ok).toBe(true);
        const basic = Buffer.from(`bot@example.com:${TOKEN}`).toString("base64");
        expect(fetchMock).toHaveBeenCalledWith(
            "https://example.atlassian.net/rest/api/2/project/VR",
            expect.objectContaining({ headers: expect.objectContaining({ Authorization: `Basic ${basic}` }) }),
        );
        expect(await getJiraConfig()).toMatchObject({ deployment: "cloud", email: "bot@example.com" });
    });


    it("refuses Jira Cloud without the account email, before calling Jira or saving", async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);

        const res = await testAndSave({ deployment: "cloud", baseUrl: "https://example.atlassian.net", token: TOKEN, project: "VR" });

        expect((await res.json()).result.ok).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(db.settings.size).toBe(0);
        expect(db.secrets.size).toBe(0);
    });
    // The identity provider answers discovery, then the token endpoint; what it says about the made-up code decides the save.
    function identityProvider(tokenError: string) {
        return vi.fn(async (url: string, init?: RequestInit) => {
            if (init?.method === "POST") {
                return { ok: false, status: 400, json: async () => ({ error: tokenError }) };
            }
            return { ok: true, status: 200, json: async () => ({
                authorization_endpoint: "https://idp.example/auth",
                token_endpoint: "https://idp.example/token",
                userinfo_endpoint: "https://idp.example/userinfo",
            }) };
        });
    }

    it("saves the SSO client once the identity provider only rejects the made-up code", async () => {
        const fetchMock = identityProvider("invalid_grant");
        vi.stubGlobal("fetch", fetchMock);

        const res = await testAndSave({ issuer: "https://idp.example/realms/vr", clientId: "video-review", clientSecret: "s3cret" }, "oidc");

        expect((await res.json()).result.ok).toBe(true);
        expect(fetchMock).toHaveBeenCalledWith("https://idp.example/realms/vr/.well-known/openid-configuration", expect.anything());
        expect(fetchMock).toHaveBeenCalledWith("https://idp.example/token", expect.objectContaining({
            method: "POST",
            headers: expect.objectContaining({ Authorization: `Basic ${Buffer.from("video-review:s3cret").toString("base64")}` }),
        }));
        expect(db.settings.get("oidc.clientId")).toBe("video-review");
        expect(db.secrets.has("oidc.clientSecret")).toBe(true);
    });

    it("does not keep an SSO client the identity provider turns away", async () => {
        vi.stubGlobal("fetch", identityProvider("unauthorized_client"));

        const res = await testAndSave({ issuer: "https://idp.example/realms/vr", clientId: "video-review", clientSecret: "wrong" }, "oidc");

        expect((await res.json()).result.ok).toBe(false);
        expect(db.settings.has("oidc.clientId")).toBe(false);
        expect(db.secrets.has("oidc.clientSecret")).toBe(false);
    });
});
