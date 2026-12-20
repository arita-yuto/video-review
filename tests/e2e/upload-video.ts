import { expect, type APIRequestContext } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import fs from "node:fs";
import path from "node:path";

// Seeded admin user (see prisma/seed/user.ts).
const UPLOADER = { email: "Bocchi@example.com", password: "pass123" };
const VIDEO = path.join(process.cwd(), "tests/fixtures/preview.mp4");

// The seed ships no media bytes, so a test that plays brings its own video; the upload screen has its own test.
// The same title again adds a revision to that video.
async function signIn(request: APIRequestContext) {
    const signedIn = await request.post("/api/v1/auth/login/password", { data: UPLOADER });
    return { Authorization: `Bearer ${(await signedIn.json()).token}` };
}

export async function uploadVideo(request: APIRequestContext, title: string): Promise<string> {
    const auth = await signIn(request);

    const init = await request.post("/api/v1/videos/upload/init", { headers: auth, multipart: { title, folderKey: "e2e-media" } });
    const { url, session } = await init.json() as { url: string; session: { id: string } };

    const bytes = fs.readFileSync(VIDEO);
    const transfer = await request.post(url, {
        headers: {
            ...auth,
            "Tus-Resumable": "1.0.0",
            "Upload-Length": String(bytes.length),
            "Upload-Metadata": `sessionId ${Buffer.from(session.id).toString("base64")}`,
            "Content-Type": "application/offset+octet-stream",
        },
        data: bytes,
    });
    expect(transfer.ok()).toBe(true);

    const finish = await request.post(`/api/v1/videos/upload/finish?session_id=${session.id}`, { headers: auth });
    expect(finish.ok()).toBe(true);
    return (await finish.json()).videoId as string;
}

export async function addComment(request: APIRequestContext, videoId: string, videoRevNum: number, time: number) {
    const created = await request.post("/api/v1/comments", {
        headers: await signIn(request),
        data: { videoId, videoRevNum, userName: "Bocchi", userEmail: UPLOADER.email, comment: `at ${time}`, time },
    });
    expect(created.status()).toBe(201);
}

// Stands in for the worker, which doesn't run in e2e.
export const FIXTURE_FPS = 10;

export async function setFps(videoId: string, fps: number | null) {
    const prisma = new PrismaClient();
    try {
        await prisma.videoRevision.updateMany({ where: { videoId }, data: { fps } });
    } finally {
        await prisma.$disconnect();
    }
}
