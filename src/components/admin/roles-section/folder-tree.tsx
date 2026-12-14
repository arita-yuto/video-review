"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { Film } from "lucide-react";
import { Checkbox } from "@/ui/checkbox";
import { Label } from "@/ui/label";

export type FolderNode = { path: string; name: string; children: FolderNode[] };

// `folders` cover the folders under them; `exactFolders` give only their own videos.
export type FolderSelection = { folders: string[]; exactFolders: string[] };

export function FolderTree({ nodes, folders, exactFolders, onChange }: {
    nodes: FolderNode[];
    folders: string[];
    exactFolders: string[];
    onChange: (selection: FolderSelection) => void;
}) {
    const t = useTranslations("admin-settings");
    const id = useId();
    const leaves = selectedLeaves(nodes, { folders, exactFolders }, false);

    function changeLeaves(paths: string[], selected: boolean) {
        const keptLeaves = leaves.filter(path => !paths.includes(path));
        const stored = storedSelection(nodes, selected ? [...keptLeaves, ...paths] : keptLeaves);
        const treePaths = nodes.flatMap(leafPaths);

        onChange({
            folders: [...folders.filter(path => !treePaths.includes(path)), ...stored.folders],
            exactFolders: [...exactFolders.filter(path => !treePaths.includes(path)), ...stored.exactFolders],
        });
    }

    function renderNodes(siblings: FolderNode[]) {
        return siblings.map(node => {
            const state = folderState(node, leaves);

            return (
                <div key={node.path}>
                    <div className="flex items-center gap-2 py-1">
                        <Checkbox
                            id={`${id}-folder-${node.path}`}
                            checked={state}
                            onCheckedChange={() => changeLeaves(leafPaths(node), state !== true)}
                        />
                        <Label htmlFor={`${id}-folder-${node.path}`} title={node.path} className="text-base font-normal">{node.name}</Label>
                    </div>

                    {node.children.length > 0 && (
                        <div className="pl-6">
                            <div className="flex items-center gap-2 py-1">
                                <Checkbox
                                    id={`${id}-videos-${node.path}`}
                                    checked={leaves.includes(node.path)}
                                    onCheckedChange={() => changeLeaves([node.path], !leaves.includes(node.path))}
                                />
                                <Label htmlFor={`${id}-videos-${node.path}`} className="text-base font-normal">
                                    <Film className="size-4 shrink-0 text-muted-foreground" />
                                    {t("roles.folderVideos")}
                                </Label>
                            </div>

                            {renderNodes(node.children)}
                        </div>
                    )}
                </div>
            );
        });
    }

    if (nodes.length === 0) {
        return <p className="text-sm text-muted-foreground">{t("roles.noFolders")}</p>;
    }

    return <div>{renderNodes(nodes)}</div>;
}

// A leaf is named by its folder's path: the folder's own videos, or the folder itself when it has no children.
function leafPaths(node: FolderNode): string[] {
    return [node.path, ...node.children.flatMap(leafPaths)];
}

// `covered` is true when an ancestor of `siblings` is in `folders`.
export function selectedLeaves(siblings: FolderNode[], selection: FolderSelection, covered: boolean): string[] {
    return siblings.flatMap(node => {
        const nodeCovered = covered || selection.folders.includes(node.path);
        const leafSelected = nodeCovered || selection.exactFolders.includes(node.path);

        return [...(leafSelected ? [node.path] : []), ...selectedLeaves(node.children, selection, nodeCovered)];
    });
}

function folderState(node: FolderNode, leaves: string[]): boolean | "indeterminate" {
    const paths = leafPaths(node);
    const selectedCount = paths.filter(path => leaves.includes(path)).length;

    if (selectedCount === paths.length) {
        return true;
    }

    return selectedCount > 0 ? "indeterminate" : false;
}

export function storedSelection(siblings: FolderNode[], leaves: string[]): FolderSelection {
    const stored: FolderSelection = { folders: [], exactFolders: [] };

    for (const node of siblings) {
        if (folderState(node, leaves) === true) {
            stored.folders.push(node.path);
            continue;
        }

        if (leaves.includes(node.path)) {
            stored.exactFolders.push(node.path);
        }

        const childrenStored = storedSelection(node.children, leaves);
        stored.folders.push(...childrenStored.folders);
        stored.exactFolders.push(...childrenStored.exactFolders);
    }

    return stored;
}

// A folder key names its parents too: "a/b/c" gives nodes for "a" and "a/b".
export function buildFolderTree(folderKeys: string[]): FolderNode[] {
    const roots: FolderNode[] = [];
    const nodes = new Map<string, FolderNode>();

    for (const folderKey of folderKeys) {
        let siblings = roots;
        let path = "";

        for (const name of folderKey.split("/").filter(Boolean)) {
            path = path ? `${path}/${name}` : name;

            let node = nodes.get(path);
            if (!node) {
                node = { path, name, children: [] };
                nodes.set(path, node);
                siblings.push(node);
            }

            siblings = node.children;
        }
    }

    for (const siblings of [roots, ...[...nodes.values()].map(node => node.children)]) {
        siblings.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    }

    return roots;
}
