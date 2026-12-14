"use client";

import { ChevronDown } from "lucide-react";
import { Button } from "@/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/ui/dropdown-menu";

export interface RoleOption {
    id: string;
    label: string;
    // Held alone.
    exclusive: boolean;
}

export function RoleSelect({ options, heldLabels, value, label, disabled, onChange }: {
    options: RoleOption[];
    // Shown on the trigger; a held role can be missing from the options.
    heldLabels: string[];
    value: string[];
    label: string;
    disabled: boolean;
    onChange: (roleIds: string[]) => void;
}) {
    const SHOWN_LABELS = 2;

    const ticked = options.filter(option => value.includes(option.id));
    const hiddenCount = heldLabels.length - SHOWN_LABELS;
    const shownLabels = heldLabels.slice(0, SHOWN_LABELS).join(", ");

    function toggle(option: RoleOption, checked: boolean) {
        const kept = ticked.filter(other => other.id !== option.id);
        const added = option.exclusive ? [option] : [...kept.filter(other => !other.exclusive), option];

        onChange((checked ? added : kept).map(other => other.id));
    }

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" aria-label={label} disabled={disabled}>
                    {hiddenCount > 0 ? `${shownLabels} +${hiddenCount}` : shownLabels}
                    <ChevronDown className="opacity-50" />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
                {options.map(option => (
                    <DropdownMenuCheckboxItem
                        key={option.id}
                        checked={value.includes(option.id)}
                        // A user needs at least one role.
                        disabled={ticked.length === 1 && ticked[0].id === option.id}
                        onCheckedChange={(checked) => toggle(option, checked)}
                        // Stay open so several roles can be ticked in one go.
                        onSelect={(e) => e.preventDefault()}
                    >
                        {option.label}
                    </DropdownMenuCheckboxItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
