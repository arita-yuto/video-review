import { useState } from "react";
import { useTranslations } from "next-intl";
import { api, readError } from "@/api";
import { folderName } from "@/lib/folder-path";
import type { OrganizeDialogProps } from "@/components/review/browser/video-tree/organize-tree/organize-dialog";

export function useFolderDelete(onDeleted: () => void) {
    const t = useTranslations("video-list-panel.organize.delete");
    const [asking, setAsking] = useState<string | null>(null);
    const [refusal, setRefusal] = useState<string | null>(null);

    const deleteFolder = async (path: string) => {
        try {
            const res = await api.videos.folders.$delete({ json: { path } });
            if (res.status !== 200) {
                setRefusal(`${t("failed")}: ${await readError(res)}`);
                return;
            }
        } catch (e) {
            setRefusal(`${t("failed")}: ${e instanceof Error ? e.message : String(e)}`);
            return;
        }

        onDeleted();
    };

    // Asks first, since the empty folders under it are deleted too.
    const askDelete = (path: string) => setAsking(path);

    const close = () => {
        setAsking(null);
        setRefusal(null);
    };

    const deleteDialog = ((): OrganizeDialogProps | null => {
        if (refusal !== null) {
            return { title: t("title"), message: refusal, onClose: close };
        }
        if (asking === null) {
            return null;
        }

        return {
            title: t("title"),
            message: t("confirm", { folder: folderName(asking) }),
            onClose: close,
            confirm: {
                label: t("action"),
                onConfirm: () => {
                    close();
                    void deleteFolder(asking);
                },
            },
        };
    })();

    return { askDelete, deleteDialog };
}
