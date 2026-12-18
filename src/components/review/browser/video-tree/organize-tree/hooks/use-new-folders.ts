import { useState } from "react";
import type { VideoWithRevision } from "@/lib/db-types";
import { useCreators } from "@/components/review/browser/video-tree/organize-tree/hooks/operations/creators";
import { useVideoListStore } from "@/components/review/browser/stores/video-list-store";

// Folders made with New folder that have no name yet. Naming one sends it to the server; leaving the name empty drops it.
export function useNewFolders(videos: VideoWithRevision[], folders: string[], onMade: (path: string) => void) {
    const { newFolderPath } = useCreators(videos, folders);
    const paths = useVideoListStore((s) => s.newFolders);
    const addNewFolder = useVideoListStore((s) => s.addNewFolder);
    const revealFolders = useVideoListStore((s) => s.revealFolders);
    const removeNewFolder = useVideoListStore((s) => s.removeNewFolder);
    // Just made and not yet named.
    const [unnamed, setUnnamed] = useState<string | null>(null);

    const add = (parent: string) => {
        const path = newFolderPath(parent, paths);
        addNewFolder(path);
        setUnnamed(path);
        return path;
    };

    // The server has the folder under `to` now, so it is no longer one of these.
    const made = (from: string, to: string) => {
        removeNewFolder(from);
        setUnnamed(null);
        revealFolders([to]);
        onMade(to);
    };

    const remove = (path: string) => {
        removeNewFolder(path);
        setUnnamed(null);
    };

    const isNew = (path: string) => paths.includes(path);

    return { paths, unnamed, isNew, add, made, remove };
}

export type NewFolders = ReturnType<typeof useNewFolders>;
