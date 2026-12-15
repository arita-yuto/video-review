"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { CircleArrowUp, ExternalLink, Globe, LogOut, RefreshCw, Settings, ShieldUser, Tag, UserPen } from "lucide-react";
import { useLatestRelease } from "@/components/hooks/use-latest-release";
import { useProcessingStatus } from "@/components/hooks/use-processing-status";
import { useRunningVersion } from "@/components/hooks/use-running-version";
import { ReleaseDialog } from "@/components/admin/release-dialog";
import { Locales, useLocale } from "@/app/locale-provider";
import { useAuthStore } from "@/components/stores/auth-store";
import { useCan } from "@/components/hooks/use-can";
import { createDocsLink } from "@/lib/url";
import { useIsMobile } from "@/lib/hooks/use-mobile";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger,
    DropdownMenuTrigger,
} from "@/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/ui/sidebar";
import { Button } from "@/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/ui/tooltip";
import { AccountSummary } from "@/components/account/account-summary";
import { AccountAvatar } from "@/components/controls/account-avatar";
import EditUserProfileDialog from "@/components/account/edit-user-profile";
import AdminSettingsDialog from "@/components/admin/admin-settings";

// `compact` renders an avatar-only trigger for a title row instead of the footer row.
export function AccountMenu({ compact = false }: { compact?: boolean }) {
    const t = useTranslations("setting");
    const { locale } = useLocale();
    const { verifyAuth, displayName, email } = useAuthStore();
    const canUseTeam = useCan("team:use");
    const canAccessAdmin = useCan("admin:access");
    const isMobile = useIsMobile();

    const [isLogged, setLogged] = useState(false);
    const [editProfileOpen, setEditProfileOpen] = useState(false);
    const [adminSettingsOpen, setAdminSettingsOpen] = useState(false);
    const [releaseOpen, setReleaseOpen] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);

    useEffect(() => {
        void (async () => {
            try {
                setLogged((await verifyAuth()) !== null);
            } catch {
                setLogged(false);
            }
        })();
    }, []);

    const latest = useLatestRelease(isLogged && canAccessAdmin);
    const running = useRunningVersion();
    const processingStatus = useProcessingStatus(isLogged && canAccessAdmin, menuOpen);
    const unprocessedCount = (processingStatus?.waiting ?? 0) + (processingStatus?.processing ?? 0);
    const hasNotice = latest !== null || unprocessedCount > 0;

    const menu = (
        <DropdownMenu onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
                {compact ? (
                    <Button variant="ghost" size="icon-sm" aria-label={t("title")} className="relative">
                        <AccountAvatar email={email} className="size-6" />
                        {hasNotice && <span className="notice-dot" />}
                    </Button>
                ) : (
                    <SidebarMenuButton size="lg" aria-label={t("title")} className="relative">
                        <AccountSummary displayName={displayName ?? ""} email={email} />
                        <Settings />
                        {hasNotice && <span className="notice-dot" />}
                    </SidebarMenuButton>
                )}
            </DropdownMenuTrigger>

            <DropdownMenuContent side={compact ? "bottom" : "top"} align={compact ? "end" : "start"} className="w-60">
                <DropdownMenuLabel className="font-normal">
                    <div className="flex items-center gap-2">
                        <AccountSummary displayName={displayName ?? ""} email={email} />
                    </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />

                {latest ? (
                    <DropdownMenuItem onSelect={() => setReleaseOpen(true)}>
                        <CircleArrowUp />
                        {t("updateAvailable", { version: latest.version })}
                    </DropdownMenuItem>
                ) : running && (
                    <DropdownMenuItem disabled>
                        <Tag />
                        {running}
                    </DropdownMenuItem>
                )}
                {unprocessedCount > 0 && (
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <DropdownMenuItem asChild>
                                <a href={createDocsLink("features/video-processing", locale)} target="_blank" rel="noopener noreferrer">
                                    <RefreshCw />
                                    {t("unprocessedVideos", { count: unprocessedCount })}
                                    <ExternalLink className="ml-auto" />
                                </a>
                            </DropdownMenuItem>
                        </TooltipTrigger>
                        <TooltipContent side="right">{t("processingGuide")}</TooltipContent>
                    </Tooltip>
                )}
                {isLogged && canUseTeam && (
                    <DropdownMenuItem onSelect={() => setEditProfileOpen(true)}>
                        <UserPen />
                        {t("editProfile")}
                    </DropdownMenuItem>
                )}
                {/* The admin screen is not laid out for a small screen. */}
                {isLogged && canAccessAdmin && !isMobile && (
                    <DropdownMenuItem onSelect={() => setAdminSettingsOpen(true)}>
                        <ShieldUser />
                        {t("administration")}
                    </DropdownMenuItem>
                )}

                <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                        <Globe />
                        {t("language")}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                        <LanguageItems />
                    </DropdownMenuSubContent>
                </DropdownMenuSub>

                {isLogged && (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => useAuthStore.getState().logout()}>
                            <LogOut />
                            {t("logout")}
                        </DropdownMenuItem>
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );

    return (
        <>
            {compact ? menu : (
                <SidebarMenu>
                    <SidebarMenuItem>{menu}</SidebarMenuItem>
                </SidebarMenu>
            )}

            {/* Outside the menu, which closes when an item is chosen. */}
            <EditUserProfileDialog open={editProfileOpen} onClose={() => setEditProfileOpen(false)} />
            <AdminSettingsDialog open={adminSettingsOpen} onClose={() => setAdminSettingsOpen(false)} />
            {latest && <ReleaseDialog release={latest} open={releaseOpen} onOpenChange={setReleaseOpen} />}
        </>
    );
}

export function LanguageMenu() {
    const t = useTranslations("setting");

    return (
        <div className="absolute bottom-4 left-4">
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={t("language")}>
                        <Globe />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start">
                    <LanguageItems />
                </DropdownMenuContent>
            </DropdownMenu>
        </div>
    );
}

function LanguageItems() {
    const { locale, setLocale } = useLocale();

    return (
        <DropdownMenuRadioGroup value={locale} onValueChange={setLocale}>
            {Object.entries(Locales).map(([code, { name }]) => (
                <DropdownMenuRadioItem key={code} value={code}>
                    {name}
                </DropdownMenuRadioItem>
            ))}
        </DropdownMenuRadioGroup>
    );
}
