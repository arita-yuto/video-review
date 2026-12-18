import { useCallback, useEffect, useState } from "react";
import { api } from "@/api";
import type { VideoWithRevision } from "@/lib/db-types";

// Every video and folder, unfiltered, kept apart so the browsing list's filtered videos survive the mode.
export function useAllVideos() {
    const [videos, setVideos] = useState<VideoWithRevision[]>([]);
    const [folders, setFolders] = useState<string[]>([]);

    const reload = useCallback(async () => {
        const [videosRes, foldersRes] = await Promise.all([api.videos.index.$get({ query: {} }), api.videos.folders.$get()]);
        if (videosRes.status !== 200) {
            throw new Error("Failed to fetch videos");
        }
        if (foldersRes.status !== 200) {
            throw new Error("Failed to fetch folders");
        }
        setVideos(await videosRes.json());
        setFolders(await foldersRes.json());
    }, []);

    useEffect(() => {
        reload().catch((reason) => console.error(reason));
    }, [reload]);

    // A folder the server just made is shown at once, ahead of the reload that confirms it.
    const addFolder = useCallback((path: string) => setFolders((known) => known.includes(path) ? known : [...known, path]), []);

    return { videos, folders, addFolder, reload };
}
