// A folder is a path such as "a/b", with "" for the top level. Videos name theirs in their folder key.

export const MAX_FOLDER_KEY_LENGTH = 1024;

export function parentPath(path: string): string {
    return path.slice(0, Math.max(path.lastIndexOf("/"), 0));
}

export function folderName(path: string): string {
    return path.slice(path.lastIndexOf("/") + 1);
}

export function childPath(parent: string, name: string): string {
    return parent ? `${parent}/${name}` : name;
}

// "a" holds itself and "a/b", but not "ab".
export function isInFolder(key: string, folder: string): boolean {
    return key === folder || key.startsWith(`${folder}/`);
}

// "a/b/" typed by hand means "a/b". A loop, not /\/+$/: that regex backtracks quadratically on untrusted input.
export function trimTrailingSlashes(path: string): string {
    let end = path.length;
    while (end > 0 && path[end - 1] === "/") {
        end--;
    }
    return path.slice(0, end);
}

// Drops empty segments and the spaces around them, so "/a//b/" and "a / b" both mean "a/b".
export function normalizedFolderKey(path: string): string {
    return path.split("/").map((part) => part.trim()).filter(Boolean).join("/");
}

// Keeps the last segment, since a client may send a whole path with either separator, and drops control characters.
export function normalizedFileName(fileName: string | undefined): string | null {
    const maxLength = 255;
    const baseName = (fileName ?? "").split(/[\\/]/).at(-1) ?? "";

    // Postgres rejects a text value that holds a NUL.
    return baseName.replace(/\p{Cc}/gu, "").trim().slice(0, maxLength) || null;
}
