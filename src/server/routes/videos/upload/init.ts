import { createRoute } from "@hono/zod-openapi";
import { createRouter } from "@/server/lib/openapi/router";
import { authorize, type AuthIdentity } from "@/server/lib/token";
import { rolesGrantInFolder } from "@/server/lib/videos/role-scope";
import { ServerError } from "@/server/lib/server-error";
import { VideoReviewStorage } from "@/server/lib/storage";
import { env } from "@/server/lib/env/storage-env";
import { getUploadChunkMb } from "@/server/lib/integrations/general";
import { createSession } from "@/server/lib/upload-session";
import { UploadStorageType } from "@/lib/db-types";
import { videoRevisionKey } from "@/lib/storage-key";
import { normalizedFileName, normalizedFolderKey } from "@/lib/folder-path";
import Busboy from "busboy";
import { Readable } from "stream";
import { ContentfulStatusCode } from "hono/utils/http-status";
import type { Video } from "@prisma/client";

export const initRouter = createRouter()
    .openapi(createRoute({
        method: "post",
        summary: "Init upload",
        description: "Initializes an upload session and provides a pre-signed URL for uploading the video. "
            + "The multipart fields are title and folderKey, or videoId to add a revision to that video (title and folderKey are then ignored), "
            + "plus the optional scenePath, vcsWatchPaths and originalFileName (the name the file has on the uploader's machine).",
        path: "/",
        requestBody: {
            required: true,
            content: {
                "multipart/form-data": {
                    schema: {
                        type: "object",
                        properties: {
                            path: {
                                type: "string",
                                description: "The path where the drawing will be saved",
                            },
                        },
                        required: ["path"],
                    },
                },
            },
        },
        responses: {
            200: {
                description: "Init upload",
            },
            400: {
                description: "Bad request",
            },
            401: {
                description: "Unauthorized",
            },
            403: {
                description: "Forbidden",
            },
            404: {
                description: "Video not found",
            },
        },
    }), async (c) => {
        const db = c.get("db");
        let auth: AuthIdentity;
        try {
            auth = await authorize(c.req.raw, "videos:manage");
        } catch (e) {
            if (e instanceof ServerError) {
                return c.json({ error: e.message }, e.status as ContentfulStatusCode);
            }
            return c.json({ error: "unauthorized" }, { status: 401 });
        }

        console.log("[upload.init] called");

        return new Promise<Response>((resolve) => {
            const contentType = c.req.header("content-type") || "";
            const busboy = Busboy({ headers: { "content-type": contentType } });
            const fields: { [key: string]: string } = {};
            let settled = false;

            const complete = (response: Response) => {
                if (settled) return;
                settled = true;
                resolve(response);
            };

            const fail = (err: any) => {
                console.error("[upload.init] failed", err);
                complete(c.json({ error: "Upload failed" }, { status: 500 }));
            };

            busboy.on("field", (name, val) => {
                fields[name] = val;
            });

            busboy.on('finish', async function () {
                try {
                    const targetVideoId = fields["videoId"];
                    const originalFileName = normalizedFileName(fields["originalFileName"]);
                    let title = fields["title"];
                    let folderKey = normalizedFolderKey(fields["folderKey"] ?? "");
                    let scenePath = fields["scenePath"];
                    let vcsWatchPaths = fields["vcsWatchPaths"]
                        ? fields["vcsWatchPaths"].split(",").map(p => p.trim()).filter(Boolean)
                        : [];
                    let video: Video | null = null;
                    console.log("[upload.init] fields", { targetVideoId, title, folderKey, scenePath, vcsWatchPaths });

                    if (targetVideoId) {
                        video = await db.video.findFirst({ where: { id: targetVideoId, deleted: false } });
                        if (!video) {
                            complete(c.json({ error: "video not found" }, { status: 404 }));
                            return;
                        }

                        title = video.title;
                        folderKey = video.folderKey;

                        // finish writes both onto the video, so an upload that sends neither keeps what the video has.
                        if (fields["scenePath"] === undefined && video.scenePath !== null) {
                            scenePath = video.scenePath;
                        }
                        if (fields["vcsWatchPaths"] === undefined) {
                            vcsWatchPaths = video.vcsWatchPaths;
                        }
                    }

                    if (!title || !folderKey) {
                        complete(c.json({ error: "missing parameter" }, { status: 400 }));
                        return;
                    }

                    if (!rolesGrantInFolder(auth.roles, "videos:manage", folderKey)) {
                        complete(c.json({ error: "forbidden" }, { status: 403 }));
                        return;
                    }

                    let nextRev = 1;
                    if (!video) {
                        // An older upload may have stored the key as sent, such as "a/b/", so stored keys are compared normalized.
                        const titled = await db.video.findMany({ where: { title } });
                        video = titled.find((candidate) => candidate.folderKey === folderKey)
                            ?? titled.find((candidate) => normalizedFolderKey(candidate.folderKey) === folderKey)
                            ?? null;

                        // finish finds the video by the session's title and folderKey.
                        if (video) {
                            folderKey = video.folderKey;
                        }
                    }

                    if (!video) {
                        console.log("[upload.init] create video (draft)", { title, folderKey });
                        video = await db.video.create({
                            data: {
                                title,
                                folderKey,
                                scenePath,
                                vcsWatchPaths,
                                latestRevisionNum: null,
                                /**
                                 * NOTE:
                                 * deleted = true means this video is NOT yet published.
                                 * This record is created at upload initialization time
                                 * to obtain a stable video.id for:
                                 * - thumbnail generation
                                 * - storage key resolution
                                 *
                                 * The flag will be set to false on upload finish.
                                 */
                                deleted: true,
                            },
                        });
                    } else {
                        const videoId = video.id;
                        nextRev = await db.$transaction(async (tx) => {
                            const latest = await tx.videoRevision.findFirst({
                                where: { videoId },
                                orderBy: { revision: "desc" },
                            });
                            return (latest?.revision ?? 0) + 1;
                        });

                        console.log("[upload.init] existing video", {
                            videoId: video.id,
                            nextRev,
                        });
                    }

                    // Stored by video id, not by folder and title: those can be renamed later, and a new
                    // video taking an old name must not land on the renamed video's files.
                    const storageKey = videoRevisionKey(video.id, nextRev);

                    const type = VideoReviewStorage.type();
                    const session = await createSession({
                        nextRev,
                        title,
                        folderKey,
                        scenePath,
                        vcsWatchPaths,
                        originalFileName,
                        storageKey,
                        storage: type as UploadStorageType,
                    });

                    console.log("[upload.init] session created", {
                        sessionId: session.id,
                        storageKey,
                        storage: type,
                    });

                    const url = await VideoReviewStorage.uploadURL(session.id, storageKey, "video/mp4");
                    console.log("[upload.init] upload url issued");
                    // The chunk size is a property of this deployment (an upload limit in front
                    // of the server), so the clients are told rather than configured.
                    complete(c.json({ url, session, chunkSize: (await getUploadChunkMb()) * 1024 * 1024 }));
                } catch (err) {
                    fail(err);
                }
            });

            busboy.on("error", err => fail(err));

            const readable = Readable.fromWeb(c.req.raw.body as any);
            readable.on("error", err => fail(err));
            readable.pipe(busboy);
        });
    });
