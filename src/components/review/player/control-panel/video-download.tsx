"use client";

import React, { useEffect, useId, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import ComboBox from "@/components/controls/combo-box";
import { ControlRow, HintedControlRow } from "@/components/controls/control-row";
import { FormDialog } from "@/components/controls/form-dialog";
import { Label } from "@/ui/label";
import { RadioGroup, RadioGroupItem } from "@/ui/radio-group";
import { Switch } from "@/ui/switch";
import { api } from "@/api";
import { useAuthStore } from "@/components/stores/auth-store";
import { useVideoStore } from "@/components/stores/video-store";
import { useConfigStore } from "@/components/stores/config-store";
import { useDownloadFileNameStore } from "@/components/review/player/control-panel/stores/download-file-name-store";
import { dateSuffix, downloadFileName, revisionSuffix, type DownloadFileNameBase, type DownloadFileNameSource } from "@/lib/download-file-name";

async function downloadVideo(videoId: string, videoRevId: string, filename: string, width?: number): Promise<void> {
    const res = await api.media.download.$get({
        query: { videoId, videoRevId, width: width ? String(width) : undefined },
    });

    if (res.status === 401) {
        useAuthStore.getState().logout();
        throw new Error("unauthorized");
    }
    if (!res.ok) {
        throw new Error("download failed");
    }

    const blob = await res.blob();

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();

    URL.revokeObjectURL(url);
}

export function VideoDownloadDialog({ videoId, videoRevId, open, onClose }: { videoId: string; videoRevId: string; open: boolean; onClose: () => void }) {
    const t = useTranslations("video-download");
    const id = useId();
    const [selectedResolution, setSelectedResolution] = useState<number | undefined>(undefined);
    const presets = useConfigStore(s => s.resolutionPresets);
    const video = useVideoStore(s => s.selectedVideo?.id === videoId ? s.selectedVideo : null);
    const videoRev = useVideoStore(s => s.revisions.find(x => x.id === videoRevId));
    const storedBase = useDownloadFileNameStore(s => s.base);
    const revisionSuffixed = useDownloadFileNameStore(s => s.revisionSuffixed);
    const dateSuffixed = useDownloadFileNameStore(s => s.dateSuffixed);
    const setBase = useDownloadFileNameStore(s => s.setBase);
    const setRevisionSuffixed = useDownloadFileNameStore(s => s.setRevisionSuffixed);
    const setDateSuffixed = useDownloadFileNameStore(s => s.setDateSuffixed);
    const resolutions = useMemo(() => {
        const res: Record<string, number | undefined> = {};
        res["original"] = undefined;
        presets.forEach((w) => {
            res[`${w}p`] = w;
        });
        return res;
    }, [presets]);

    useEffect(() => {
        if (open) {
            setSelectedResolution(undefined);
        }
    }, [open])

    const originalFileName = videoRev?.originalFileName || null;
    const base: DownloadFileNameBase = originalFileName === null ? "videoName" : storedBase;
    let source: DownloadFileNameSource | null = null;
    let filename: string | null = null;

    if (video && videoRev) {
        source = { title: video.title, revision: videoRev.revision, uploadedAt: new Date(videoRev.uploadedAt), originalFileName, width: selectedResolution ?? null };
        filename = downloadFileName(source, { base, revisionSuffixed, dateSuffixed });
    }

    const handleDownload = async () => {
        if (filename === null) {
            return;
        }

        await downloadVideo(videoId, videoRevId, filename, selectedResolution);
        toast.success(t("saved"), { description: filename });
        onClose();
    };

    return (
        <FormDialog open={open} onClose={onClose} title={t("title")} onSubmit={handleDownload} cancelLabel={t("cancel")} submitLabel={t("prepare")} submitDisabled={filename === null}>
                    {ControlRow(t("selectRes"), () => {
                        return (
                            <ComboBox
                                options={Object.entries(resolutions).map(([label, value]) => ({ label, value }))}
                                setValue={(value) => setSelectedResolution(value)}
                                value={selectedResolution}
                                placeholder="resolution..." />
                        );
                    })}

                    {ControlRow(t("fileName"), () => {
                        return (
                            <RadioGroup
                                aria-label={t("fileName")}
                                className="flex items-center"
                                value={base}
                                onValueChange={(value) => setBase(value as DownloadFileNameBase)}
                            >
                                <div className="flex items-center gap-2">
                                    <RadioGroupItem id={`${id}-video-name`} value="videoName" />
                                    <Label htmlFor={`${id}-video-name`} className="font-normal">{t("videoName")}</Label>
                                </div>
                                <div className="group flex items-center gap-2" data-disabled={originalFileName === null}>
                                    <RadioGroupItem id={`${id}-original-file-name`} value="originalFileName" disabled={originalFileName === null} />
                                    <Label htmlFor={`${id}-original-file-name`} className="font-normal">{t("originalFileName")}</Label>
                                </div>
                            </RadioGroup>
                        );
                    })}

                    <div className="flex flex-col gap-3 border-t border-border pt-4">
                        <span className="text-sm text-muted-foreground">{t("suffixOptions")}</span>

                        {HintedControlRow(t("rev"), source ? revisionSuffix(source) : undefined, () => {
                            return <Switch aria-label={t("rev")} checked={revisionSuffixed} onCheckedChange={setRevisionSuffixed} />;
                        })}

                        {HintedControlRow(t("date"), source ? dateSuffix(source) : undefined, () => {
                            return <Switch aria-label={t("date")} checked={dateSuffixed} onCheckedChange={setDateSuffixed} />;
                        })}
                    </div>

                    {filename !== null && (
                        <div className="flex flex-col gap-2 border-t border-border pt-4">
                            <span className="text-sm text-muted-foreground">{t("preview")}</span>
                            <p className="rounded-md bg-muted px-3 py-2 text-sm text-foreground wrap-break-word">{filename}</p>
                        </div>
                    )}
        </FormDialog>
    );
}

