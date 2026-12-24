import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { DownloadFileNameBase, DownloadFileNameChoices } from "@/lib/download-file-name";

interface DownloadFileNameStore extends DownloadFileNameChoices {
    setBase: (base: DownloadFileNameBase) => void;
    setRev: (rev: boolean) => void;
    setDate: (date: boolean) => void;
}

export const useDownloadFileNameStore = create<DownloadFileNameStore>()(
    persist(
        (set) => ({
            base: "videoName",
            rev: true,
            date: false,

            setBase: (base) => set({ base }),
            setRev: (rev) => set({ rev }),
            setDate: (date) => set({ date }),
        }),
        {
            name: "download-file-name",
        },
    ),
);
