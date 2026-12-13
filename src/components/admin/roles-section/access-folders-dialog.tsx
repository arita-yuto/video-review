"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { FormDialog } from "@/components/controls/form-dialog";
import { FolderTree, type FolderNode, type FolderSelection } from "@/components/admin/roles-section/folder-tree";
import type { ListedRole } from "@/components/admin/roles-section/role-row";
import { Label } from "@/ui/label";
import { Switch } from "@/ui/switch";

export type FolderAccess = Pick<ListedRole, "allFolders" | "folders" | "exactFolders">;

export function AccessFoldersDialog({ access, adminAccess, folderTree, onSubmit, onClose }: {
    access: FolderAccess;
    adminAccess: boolean;
    folderTree: FolderNode[];
    onSubmit: (access: FolderAccess) => void;
    onClose: () => void;
}) {
    const t = useTranslations("admin-settings");
    const id = useId();

    const [allFolders, setAllFolders] = useState(access.allFolders);
    const [folders, setFolders] = useState(access.folders);
    const [exactFolders, setExactFolders] = useState(access.exactFolders);

    function changeSelection(selection: FolderSelection) {
        setFolders(selection.folders);
        setExactFolders(selection.exactFolders);
    }

    return (
        <FormDialog
            open
            onClose={onClose}
            title={t("roles.columns.accessFolders")}
            onSubmit={() => onSubmit({ allFolders, folders, exactFolders })}
            submitLabel={t("roles.submit")}
            cancelLabel={t("roles.cancel")}
            size="md"
        >
            <div className="flex items-center gap-2">
                {/* A role stored with admin:access and allFolders can still turn it off. */}
                <Switch id={`${id}-all-folders`} checked={allFolders} disabled={adminAccess && !access.allFolders} onCheckedChange={setAllFolders} />
                <Label htmlFor={`${id}-all-folders`} className="font-normal">{t("roles.allFolders")}</Label>
            </div>

            {!allFolders && (
                <div className="min-h-0 flex-1 overflow-y-auto rounded-md border p-3">
                    <FolderTree nodes={folderTree} folders={folders} exactFolders={exactFolders} onChange={changeSelection} />
                </div>
            )}
        </FormDialog>
    );
}
