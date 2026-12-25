import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { DownloadFileNameBase, DownloadFileNameChoices } from "@/lib/download-file-name";

interface DownloadFileNameStore extends DownloadFileNameChoices {
    setBase: (base: DownloadFileNameBase) => void;
    setRevisionSuffixed: (revisionSuffixed: boolean) => void;
    setDateSuffixed: (dateSuffixed: boolean) => void;
}

export const useDownloadFileNameStore = create<DownloadFileNameStore>()(
    persist(
        (set) => ({
            base: "videoName",
            revisionSuffixed: true,
            dateSuffixed: false,

            setBase: (base) => set({ base }),
            setRevisionSuffixed: (revisionSuffixed) => set({ revisionSuffixed }),
            setDateSuffixed: (dateSuffixed) => set({ dateSuffixed }),
        }),
        {
            name: "download-file-name",
        },
    ),
);
