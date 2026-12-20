"use client";
import type { ComponentProps, ReactNode } from "react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Button } from "@/ui/button";
import { cn } from "@/lib/utils";

// The frame shared by form dialogs: a titled dialog whose body is a column of fields, closed by a cancel button and one primary action.
export function FormDialog({ open, onClose, title, onSubmit, submitLabel, cancelLabel, destructive, submitDisabled, cancelDisabled, message, size, children }: {
    open: boolean;
    onClose: () => void;
    title: string;
    onSubmit: () => void;
    submitLabel: string;
    cancelLabel: string;
    /** Paints the primary action red, for actions that are hard to take back. */
    destructive?: boolean;
    submitDisabled?: boolean;
    cancelDisabled?: boolean;
    /** Status or validation text shown between the fields and the buttons. */
    message?: string;
    /** A size other than default gives the body a fixed height so one child can scroll inside. */
    size?: ComponentProps<typeof DialogContent>["size"];
    children: ReactNode;
}) {
    const fixedHeight = size != null && size !== "default";

    return (
        <Dialog open={open} onOpenChange={() => onClose()}>
            <DialogContent size={size}>
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                </DialogHeader>
                <div className={cn("space-y-4", fixedHeight && "flex min-h-0 flex-1 flex-col")}>{children}</div>
                {message && <div className="text-sm text-muted-foreground mt-2 wrap-break-word">{message}</div>}
                <DialogFooter>
                    <div className="flex justify-end gap-2 mt-4">
                        <Button variant="secondary" onClick={onClose} disabled={cancelDisabled}>{cancelLabel}</Button>
                        <Button variant={destructive ? "destructive" : "default"} onClick={onSubmit} disabled={submitDisabled}>{submitLabel}</Button>
                    </div>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
