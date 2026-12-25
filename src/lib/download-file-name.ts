import { isInvalidDate } from "@/lib/utils/date-helper";

export type DownloadFileNameBase = "videoName" | "originalFileName";

export interface DownloadFileNameSource {
    title: string;
    revision: number;
    uploadedAt: Date;
    originalFileName: string | null;
    // Preset width of the downscaled copy; null is the original resolution.
    width: number | null;
}

export interface DownloadFileNameChoices {
    base: DownloadFileNameBase;
    revisionSuffixed: boolean;
    dateSuffixed: boolean;
}

const truncateBytes = (text: string, maxBytes: number) => {
    const encoder = new TextEncoder();
    let kept = "";
    let bytes = 0;

    for (const character of text) {
        bytes += encoder.encode(character).length;
        if (bytes > maxBytes) {
            break;
        }
        kept += character;
    }

    return kept;
};

const safeBaseName = (text: string) => {
    // File systems cap a name at 255 bytes; the rest is left for the suffixes and the extension.
    const MAX_BASE_BYTES = 200;
    const allowed = text.replace(/[\\/:*?"<>|\p{Cc}]/gu, "");

    return truncateBytes(allowed.replace(/^[. ]+/, ""), MAX_BASE_BYTES).replace(/[. ]+$/, "");
};

const localDateText = (date: Date) => {
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");

    return `${date.getFullYear()}-${month}-${day}`;
};

export function revisionSuffix(source: DownloadFileNameSource): string {
    return `_Rev${source.revision}`;
}

export function dateSuffix(source: DownloadFileNameSource): string {
    return isInvalidDate(source.uploadedAt) ? "" : `_${localDateText(source.uploadedAt)}`;
}

export function downloadFileName(source: DownloadFileNameSource, choices: DownloadFileNameChoices): string {
    const FALLBACK_BASE = "video";
    // Only a video extension is dropped, so a dot inside a name such as "shot_v1.2" stays.
    const VIDEO_EXTENSIONS = [".mp4", ".m4v", ".mov", ".webm", ".mkv", ".avi"];
    const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
    let base = "";

    if (choices.base === "originalFileName" && source.originalFileName !== null) {
        const fileName = source.originalFileName;
        const extension = VIDEO_EXTENSIONS.find((candidate) => fileName.toLowerCase().endsWith(candidate)) ?? "";

        base = safeBaseName(fileName.slice(0, fileName.length - extension.length));
    }
    if (base === "") {
        base = safeBaseName(source.title) || FALLBACK_BASE;
    }

    let name = base;

    if (choices.revisionSuffixed) {
        name += revisionSuffix(source);
    }
    if (choices.dateSuffixed) {
        name += dateSuffix(source);
    }
    if (source.width !== null) {
        name += `_${source.width}p`;
    }

    // Windows refuses to save a file whose name is a device name.
    if (WINDOWS_RESERVED_NAME.test(name)) {
        name += "_";
    }

    return `${name}.mp4`;
}
