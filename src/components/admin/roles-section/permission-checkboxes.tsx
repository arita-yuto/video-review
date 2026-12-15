"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { Checkbox } from "@/ui/checkbox";
import { Label } from "@/ui/label";
import type { Permission } from "@/lib/role";

// Without onChange the checkboxes only show the permissions.
export function PermissionCheckboxes({ permissions, onChange }: {
    permissions: Permission[];
    onChange?: (permissions: Permission[]) => void;
}) {
    const PERMISSION_MESSAGES: { key: Permission; message: "review" | "team" | "manage" | "comments" }[] = [
        { key: "videos:review", message: "review" },
        { key: "team:use", message: "team" },
        { key: "videos:manage", message: "manage" },
        { key: "comments:manage", message: "comments" },
    ];

    const t = useTranslations("admin-settings");
    const id = useId();

    // Only the built-in admin role holds super:admin, so one box stands for its permissions.
    if (permissions.includes("super:admin")) {
        return (
            <div title={t("roles.permissions.superAdmin.covers")} className="flex items-center gap-1.5 pr-4">
                <Checkbox id={`${id}-super:admin`} checked disabled />
                <Label htmlFor={`${id}-super:admin`} className="font-normal">
                    {t("roles.permissions.superAdmin.label")}
                </Label>
            </div>
        );
    }

    return (
        <div className="flex items-center gap-3 pr-4">
            {PERMISSION_MESSAGES.map(({ key, message }) => (
                <div key={key} title={t(`roles.permissions.${message}.covers`)} className="flex items-center gap-1.5">
                    <Checkbox
                        id={`${id}-${key}`}
                        checked={permissions.includes(key)}
                        disabled={!onChange || key === "videos:review"}
                        onCheckedChange={(checked) => onChange?.(
                            PERMISSION_MESSAGES
                                .map(permission => permission.key)
                                .filter(permission => permission === key ? checked === true : permissions.includes(permission)),
                        )}
                    />
                    <Label htmlFor={`${id}-${key}`} className="font-normal">
                        {t(`roles.permissions.${message}.label`)}
                    </Label>
                </div>
            ))}
        </div>
    );
}
