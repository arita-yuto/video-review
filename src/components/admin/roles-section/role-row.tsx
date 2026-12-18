"use client";

import { Fragment, useState } from "react";
import { Film, Pencil, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { IconAction } from "@/components/admin/icon-action";
import { PermissionCheckboxes } from "@/components/admin/roles-section/permission-checkboxes";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";
import { TableCell, TableRow } from "@/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/ui/tooltip";
import type { Permission } from "@/lib/role";

export type ListedRole = {
    key: string;
    // A role without an id is a new row the server does not have yet.
    id: string | null;
    // Locks the row so edits made during the POST are not lost.
    creating?: boolean;
    name: string;
    permissions: Permission[];
    allFolders: boolean;
    folders: string[];
    exactFolders: string[];
    userCount: number;
};

export type RoleChanges = Partial<Pick<ListedRole, "name" | "permissions" | "allFolders" | "folders" | "exactFolders">>;

// A long folder key wraps after a slash before it breaks inside a name.
function FolderKey({ folderKey }: { folderKey: string }) {
    const parts = folderKey.split(/(?<=\/)/);

    return (
        <>
            {parts.map((part, index) => (
                <Fragment key={index}>
                    {part}
                    <wbr />
                </Fragment>
            ))}
        </>
    );
}

export function RoleRow({ role, otherNames, onChange, onEditFolders, onDelete }: {
    role: ListedRole;
    otherNames: string[];
    onChange: (changes: RoleChanges) => void;
    onEditFolders: () => void;
    onDelete: () => void;
}) {
    const t = useTranslations("admin-settings");

    // Null while the name is not being edited, so the input follows role.name.
    const [draftName, setDraftName] = useState<string | null>(null);

    const trimmedName = (draftName ?? role.name).trim();
    const nameRejected = trimmedName === "" || otherNames.some(other => other.toLowerCase() === trimmedName.toLowerCase());

    function commitName() {
        if (draftName === null) {
            return;
        }

        setDraftName(null);

        if (nameRejected || trimmedName === role.name) {
            return;
        }

        onChange({ name: trimmedName });
    }

    function onNameKeyDown(e: React.KeyboardEvent) {
        // Enter also confirms an IME conversion (Safari reports keyCode 229 instead of isComposing).
        if (e.nativeEvent.isComposing || e.keyCode === 229) {
            return;
        }

        if (e.key === "Enter") {
            e.preventDefault();
            commitName();
        }
    }

    function onRowBlur(e: React.FocusEvent<HTMLTableRowElement>) {
        if (e.currentTarget.contains(e.relatedTarget)) {
            return;
        }

        if (role.name === "" && nameRejected) {
            onDelete();
        }
    }

    return (
        // tabIndex keeps a click on a label or blank area inside the row, so onRowBlur fires only when focus leaves it.
        <TableRow aria-label={role.name || t("roles.newRole")} tabIndex={-1} onBlur={onRowBlur}>
            <TableCell className="align-top">
                <Input
                    type="text"
                    autoComplete="off"
                    autoFocus={role.name === ""}
                    aria-label={t("roles.name")}
                    aria-invalid={draftName !== null && nameRejected}
                    placeholder={t("roles.name")}
                    className="w-36"
                    value={draftName ?? role.name}
                    disabled={role.creating}
                    onChange={(e) => setDraftName(e.target.value)}
                    onKeyDown={onNameKeyDown}
                    onBlur={commitName}
                />
            </TableCell>

            {/* h-9 is the height of the name input and the action buttons, so the row's first line shares one centre. */}
            <TableCell className="align-top">
                <div className="flex h-9 items-center">
                    <PermissionCheckboxes
                        permissions={role.permissions}
                        onChange={role.creating ? undefined : (permissions) => onChange({ permissions })}
                    />
                </div>
            </TableCell>

            {/* w-full with max-w-0 gives the entries the width the other columns leave, so they wrap instead of widening the table. */}
            <TableCell divider className="w-full max-w-0 align-top">
                <div className="flex items-start gap-2">
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <Button variant="ghost" size="icon" aria-label={t("roles.editFoldersLabel", { name: role.name })} disabled={role.id === null} onClick={onEditFolders}>
                                <Pencil />
                            </Button>
                        </TooltipTrigger>
                        <TooltipContent>{t("roles.editFolders")}</TooltipContent>
                    </Tooltip>

                    <ul className="min-w-0 flex-1 divide-y py-1 text-sm">
                        {role.allFolders && <li className="py-1">{t("roles.allFolders")}</li>}

                        {!role.allFolders && role.folders.length === 0 && role.exactFolders.length === 0 && (
                            <li className="py-1 text-muted-foreground">{t("roles.noFolders")}</li>
                        )}

                        {!role.allFolders && role.folders.map(folder => (
                            <li key={`folder:${folder}`} className="py-1 wrap-anywhere whitespace-normal"><FolderKey folderKey={folder} /></li>
                        ))}

                        {!role.allFolders && role.exactFolders.map(folder => (
                            <li key={`exactFolder:${folder}`} className="flex items-start gap-2 py-1">
                                <span className="wrap-anywhere whitespace-normal"><FolderKey folderKey={folder} /></span>
                                <Film aria-label={t("roles.folderVideos")} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                            </li>
                        ))}
                    </ul>
                </div>
            </TableCell>

            <TableCell divider className="align-top">
                <IconAction
                    icon={Trash2}
                    tooltip={t("roles.delete")}
                    label={t("roles.deleteLabel", { name: role.name })}
                    disabled={role.creating}
                    onClick={onDelete}
                />
            </TableCell>
        </TableRow>
    );
}
