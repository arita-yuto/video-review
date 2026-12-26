"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";
import { api } from "@/api";
import { UploadTransferError, uploadToSession } from "@/lib/upload-transfer";
import { FormDialog } from "@/components/controls/form-dialog";
import { FilePicker } from "@/components/controls/file-picker";
import ComboBox from "@/components/controls/combo-box";
import { ClearableComboBox } from "@/components/controls/clearable-fields";
import { FolderPath } from "@/components/controls/folder-path";
import { folderAncestors } from "@/components/review/browser/video-tree/folder-tree";
import { MAX_FOLDER_KEY_LENGTH, normalizedFolderKey } from "@/lib/folder-path";
import path from "path";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { toastIds } from "@/lib/toast-ids";
import { UploadSession, VideoWithRevision } from "@/lib/db-types";

const POLL_FAILURE_LIMIT = 3;

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
    return (
        <div className="flex flex-col gap-2">
            <Label htmlFor={htmlFor}>{label}</Label>
            {children}
        </div>
    );
}

// The folder, and the video in it, that are already chosen when the dialog opens.
export type UploadPreselect = { folderKey: string; videoId?: string };

export default function VideoUploadDialog({ open, preselect, onClose }: {
    open: boolean;
    preselect?: UploadPreselect;
    /** Carries the video that was just uploaded, so the list can reveal it. */
    onClose: (uploadedVideoId?: string) => void;
}) {
    type UploadStep = "input" | "uploading" | "done" | "error";

    const t = useTranslations("video-upload");
    const [folderKeys, setFolderKeys] = useState<string[]>([]);
    const [videos, setVideos] = useState<VideoWithRevision[]>([]);
    const [selectedFolderKey, setSelectedFolderKey] = useState<string>("");
    // null is a new video.
    const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
    const [name, setName] = useState("");
    const [nameTyped, setNameTyped] = useState(false);
    const [file, setFile] = useState<File | null>(null);
    const [step, setStep] = useState<UploadStep>("input");
    const [session, setSession] = useState<UploadSession | null>(null);
    const [message, setMessage] = useState("");
    const [percent, setPercent] = useState<number | null>(null);

    useEffect(() => {
        if (!open) {
            return;
        }

        // Unfiltered, unlike the list's videos, which a search narrows.
        void (async () => {
            try {
                const [videosRes, foldersRes] = await Promise.all([api.videos.index.$get({ query: {} }), api.videos.folders.$get()]);
                if (videosRes.status === 200) {
                    setVideos(await videosRes.json());
                }
                if (foldersRes.status === 200) {
                    setFolderKeys(await foldersRes.json());
                }
            } catch {

            }
        })();
    }, [open]);

    useEffect(() => {
        if (open) {
            setStep("input");
            setMessage("");
            setFile(null);
            setSelectedFolderKey(preselect ? normalizedFolderKey(preselect.folderKey) : "");
            setSelectedVideoId(preselect?.videoId ?? null);
            setName("");
            setNameTyped(false);
            setSession(null);
            setPercent(null);
        }
    }, [open])

    const folderOptions = useMemo(() => {
        const keys = new Set(folderKeys.flatMap(folderAncestors));
        if (selectedFolderKey) {
            keys.add(selectedFolderKey);
        }

        return [...keys].sort().map((key) => ({ value: key, label: key, content: <FolderPath names={key.split("/")} /> }));
    }, [folderKeys, selectedFolderKey]);

    const folderVideos = useMemo(
        () => videos
            .filter((video) => normalizedFolderKey(video.folderKey) === selectedFolderKey)
            .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true })),
        [videos, selectedFolderKey],
    );
    const selectedVideo = folderVideos.find((video) => video.id === selectedVideoId) ?? null;
    const nameTaken = !selectedVideo && folderVideos.some((video) => video.title === name.trim());

    const videoOptions: { value: string | null; label: string }[] = [
        { value: null, label: t("newVideo") },
        ...folderVideos.map((video) => ({ value: video.id, label: video.title })),
    ];

    const createFolderOption = (search: string) => {
        const key = normalizedFolderKey(search);
        if (!key || key.length > MAX_FOLDER_KEY_LENGTH || folderOptions.some((option) => option.value === key)) {
            return null;
        }

        return { value: key, label: t("createFolder", { path: key }) };
    };

    const selectFolder = (folderKey: string) => {
        setSelectedFolderKey(folderKey);
        setSelectedVideoId(null);
    };

    const selectFile = (picked: File | null) => {
        setFile(picked);
        if (picked && !nameTyped) {
            setName(path.parse(picked.name).name);
        }
    };

    const ready = !!selectedFolderKey && !!file && (!!selectedVideo || !!name.trim());

    const handleUpload = async () => {
        if (!ready || !file) {
            return;
        }

        const target = selectedVideo
            ? { videoId: selectedVideo.id }
            : { title: name.trim(), folderKey: selectedFolderKey };

        try {
            setMessage("");

            const initRes = await api.videos.upload.init.$post({ form: { ...target, originalFileName: file.name } });
            if (!initRes.ok) throw new Error("upload init failed");
            // The init route parses its multipart body by hand and declares no response schema.
            const init = (await initRes.json()) as { url: string; session: UploadSession; chunkSize: number };

            setSession(init.session);
            setStep("uploading");

            // Polling starts alongside the transfer; a rejected transfer has to stop it.
            await uploadToSession({
                url: init.url,
                session: init.session,
                chunkSize: init.chunkSize,
                file,
                onProgress: (sent, total) => setPercent(Math.floor((sent / total) * 100)),
            });

        } catch (e) {
            setStep("error");
            setMessage(e instanceof UploadTransferError && e.status === 413
                ? t("errorUploadTooLarge")
                : t("errorUpload"));
        }
    };

    useEffect(() => {
        if (step !== "uploading" || !session) return;

        let cancelled = false;
        // A large upload is polled hundreds of times, so only a run of failures is a real one.
        let consecutiveFailures = 0;

        const timer = setInterval(async () => {
            try {
                const res = await api.uploadStatus.index.$get({ query: { session_id: session.id } });
                if (cancelled) return;

                // The session is gone and no revision was created, so nothing will ever complete.
                if (res.status === 404) {
                    setStep("error");
                    setMessage(t("errorUpload"));
                    return;
                }
                // The client resolves any other status instead of throwing.
                if (res.status !== 200) {
                    if (++consecutiveFailures >= POLL_FAILURE_LIMIT) {
                        setStep("error");
                        setMessage(t("errorUpload"));
                    }
                    return;
                }

                const body = await res.json();
                const { status } = body;

                if (status === "uploaded") {
                    const finishRes = await api.videos.upload.finish.$post({ query: { session_id: session.id } });
                    if (cancelled) return;

                    if (!finishRes.ok) {
                        setStep("error");
                        setMessage(t("errorUpload"));
                        return;
                    }
                }

                if (status === "completed") {
                    setStep("done");
                    toast.success(t("uploaded"), { id: toastIds.videoUploaded(session.id) });
                    onClose(body.videoId);
                    return;
                }

                consecutiveFailures = 0;
            } catch {
                if (cancelled) return;

                if (++consecutiveFailures >= POLL_FAILURE_LIMIT) {
                    setStep("error");
                    setMessage(t("errorUpload"));
                }
            }
        }, 1500);

        return () => {
            cancelled = true;
            clearInterval(timer);
        };
    }, [step, session]);

    return (
        <FormDialog
            open={open}
            onClose={() => { if (step !== "done") onClose(); }}
            title={t("title")}
            onSubmit={handleUpload}
            cancelLabel={t("cancel")}
            submitLabel={step === "uploading"
                ? (percent === null ? t("uploading") : t("uploadingPercent", { percent }))
                : t("upload")}
            cancelDisabled={step === "uploading"}
            submitDisabled={!ready || step !== "input"}
            message={message}
        >
                <div className="flex flex-col gap-3">
                    <Field label={t("folder")} htmlFor="video-upload-folder">
                        <ComboBox
                            id="video-upload-folder"
                            className="w-full justify-between"
                            options={folderOptions}
                            value={selectedFolderKey || undefined}
                            setValue={selectFolder}
                            placeholder={t("selectFolder")}
                            searchPlaceholder={t("folderKeyPlaceholder")}
                            createOption={createFolderOption}
                        />
                    </Field>

                    <Field label={t("video")} htmlFor="video-upload-video">
                        <ClearableComboBox
                            id="video-upload-video"
                            className="min-w-0 flex-1 justify-between"
                            options={videoOptions}
                            value={selectedVideo?.id ?? null}
                            setValue={setSelectedVideoId}
                            disabled={!selectedFolderKey}
                            clearable={!!selectedVideo}
                            clearLabel={t("clearVideo")}
                            onClear={() => setSelectedVideoId(null)}
                        />
                    </Field>

                    {!selectedVideo && (
                        <Field label={t("name")} htmlFor="video-upload-name">
                            <Input
                                id="video-upload-name"
                                type="text"
                                value={name}
                                onChange={(e) => {
                                    setName(e.target.value);
                                    setNameTyped(e.target.value !== "");
                                }}
                            />
                            {nameTaken && <p className="text-sm text-warning">{t("nameTaken")}</p>}
                        </Field>
                    )}

                    <Field label={t("file")} htmlFor="video-upload-file">
                        <FilePicker id="video-upload-file" accept="video/mp4" file={file} placeholder={t("selectFile")} onChange={selectFile} />
                    </Field>
                </div>
        </FormDialog>
    );
}

