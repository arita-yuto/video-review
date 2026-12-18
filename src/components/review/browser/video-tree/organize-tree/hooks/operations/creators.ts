import { useTranslations } from "next-intl";
import { api, readError } from "@/api";
import type { VideoWithRevision } from "@/lib/db-types";
import { childPath, isInFolder, parentPath } from "@/lib/folder-path";
import type { Renamer } from "@/components/controls/rename-input";
import type { FolderNode } from "@/components/review/browser/video-tree/folder-tree";
import { useRenamers } from "@/components/review/browser/video-tree/organize-tree/hooks/operations/renamers";

// How organize mode makes folders: a folder is sent to the server once it is named, and stays there until it is deleted.
export function useCreators(videos: VideoWithRevision[], folders: string[]) {
    const t = useTranslations("video-list-panel.organize");
    const { checkFolderName } = useRenamers(videos);

    // Under a stand-in name that no folder there has, until it is named.
    const newFolderPath = (parent: string, newFolders: string[]) => {
        const taken = (path: string) => [...videos.map((v) => v.folderKey), ...folders, ...newFolders].some((key) => isInFolder(key, path));

        let path = childPath(parent, "New folder");
        for (let n = 2; taken(path); n++) {
            path = childPath(parent, `New folder ${n}`);
        }

        return path;
    };

    // Called with the path the server made, which may differ from what was typed by the spaces around a name.
    const newFolderRenamer = (folder: FolderNode, siblings: FolderNode[], name: string, onMade: (path: string) => void): Renamer => ({
        name,
        check: checkFolderName(folder, siblings),
        commit: async (next) => {
            try {
                const res = await api.videos.folders.$post({ json: { path: childPath(parentPath(folder.path), next) } });
                if (res.status === 409) {
                    return t("rename.folderTaken");
                }
                if (res.status !== 201) {
                    return `${t("create.failed")}: ${await readError(res)}`;
                }

                onMade((await res.json()).path);
                return null;
            } catch (e) {
                return `${t("create.failed")}: ${e instanceof Error ? e.message : String(e)}`;
            }
        },
    });

    return { newFolderPath, newFolderRenamer };
}
