import "server-only";
import { WebClient } from "@slack/web-api";
import { z } from "@hono/zod-openapi";
import { env } from "@/server/lib/env";
import { defineIntegration, TestResultSchema } from "@/server/lib/integrations/define";
import { getConfig, getPlainField } from "@/server/lib/integrations/store";

// The client's defaults retry for about half an hour, which would leave the admin waiting.
const adminClient = (token: string | undefined) => new WebClient(token, { retryConfig: { retries: 0 }, timeout: 10_000 });

// Slack's API host is fixed, so nothing here decides where the token goes.
export const slack = defineIntegration({
    name: "slack",
    fields: {
        token: { kind: "secret", env: () => env.SLACK_API_TOKEN },
        // Sharing the file needs the channel's ID; a name only gets the text through.
        channel: { kind: "plain", env: () => env.SLACK_POST_CH, schema: z.string().regex(/^[CGD][A-Z0-9]+$/, "enter the channel ID, such as C0123ABCD") },
        team: { kind: "plain", env: () => env.SLACK_TEAM },
    },
    testSchema: TestResultSchema.extend({ team: z.string().optional() }),
    check: () => true,
    canTest: ({ token }) => !!token,
    test: async ({ token, channel }) => {
        const client = adminClient(token);
        try {
            const res = await client.auth.test();
            // A valid token says nothing about the channel or the app's scopes, so with a channel the test posts the way a comment does.
            // Without one the token still serves avatars, and there is nowhere to post.
            if (channel) {
                // A 1x1 PNG, so the test uploads a file the way a comment's screenshot is uploaded.
                const testImage = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
                const image = new File([Buffer.from(testImage, "base64")], "videoreview-test.png", { type: "image/png" });
                await postSlackMessage(client, channel, "Slack test from VideoReview.", image);
            }
            return { ok: true, team: res.team };
        } catch (e) {
            return { ok: false, error: slackErrorReason(e) };
        }
    },
    // The dot must not post each time the screen opens, so it only asks Slack whether the token is valid.
    probe: async ({ token }) => {
        try {
            await adminClient(token).auth.test();
            return true;
        } catch {
            return false;
        }
    },
});

export const getSlackConfig = () => getConfig(slack);

export const getSlackTeam = () => getPlainField(slack, "team");

let cached: { token: string; client: WebClient } | undefined;

// Rebuilt when the saved token changes, so a token saved from the admin screen applies at once.
export async function getSlackClient(): Promise<WebClient | null> {
    const { token } = await getSlackConfig();
    if (!token) {
        return null;
    }

    if (cached?.token !== token) {
        cached = { token, client: new WebClient(token) };
    }
    return cached.client;
}

// A step of the post that failed without Slack's API naming a reason.
class SlackPostError extends Error {}

// Uploads the file, posts the text, then shares the file in the channel; throws on the first step that fails.
export async function postSlackMessage(client: WebClient, channel: string, text: string, file: File) {
    const prepared = await client.files.getUploadURLExternal({ filename: file.name, length: file.size });
    if (!prepared.ok || !prepared.upload_url || !prepared.file_id) {
        throw new SlackPostError("failed to prepare slack upload");
    }

    const form = new FormData();
    form.append("filename", file.name);
    form.append("file", file, file.name);

    const uploaded = await fetch(prepared.upload_url, { method: "POST", body: form });
    if (!uploaded.ok) {
        throw new SlackPostError("failed to upload file to slack");
    }

    const message = await client.chat.postMessage({ channel, text });
    if (!message.ok || !message.ts || !message.channel) {
        throw new SlackPostError("failed to post slack message");
    }

    try {
        const shared = await client.files.completeUploadExternal({
            channel_id: channel,
            files: [{ id: prepared.file_id, title: file.name }],
        });
        if (!shared.ok) {
            throw new SlackPostError("failed to upload file");
        }
    } catch (e) {
        // The message is already in the channel, so say there that its file is missing.
        await client.chat.postMessage({ channel, thread_ts: message.ts, text: "file upload failed" }).catch(() => {});
        throw e;
    }

    return { ts: message.ts, channel: message.channel };
}

// The client throws on every refusal with Slack's own reason in data.error; the common ones get what to do about them.
export function slackErrorReason(e: unknown): string {
    const data = (e as { data?: { error?: string; needed?: string } }).data;
    const reason = data?.error;
    if (!reason) {
        return e instanceof SlackPostError ? e.message : "slack could not be reached";
    }

    switch (reason) {
        case "missing_scope":
            return `missing_scope: the Slack app needs the ${data.needed ?? "missing"} scope`;
        case "not_in_channel":
            return "not_in_channel: invite the Slack app to the channel";
        case "channel_not_found":
            return "channel_not_found: enter the channel ID, and invite the Slack app if the channel is private";
        default:
            return reason;
    }
}
