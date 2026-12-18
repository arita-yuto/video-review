import { create } from "zustand";
import { persist } from "zustand/middleware";

interface VideoDeleteStore {
    emptyFolderDeletion: boolean;
    setEmptyFolderDeletion: (emptyFolderDeletion: boolean) => void;
}

export const useVideoDeleteStore = create<VideoDeleteStore>()(
    persist(
        (set) => ({
            emptyFolderDeletion: false,
            setEmptyFolderDeletion: (emptyFolderDeletion) => set({ emptyFolderDeletion }),
        }),
        {
            name: "video-delete",
        },
    ),
);
