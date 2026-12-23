"use client";

import { useEffect } from "react";
import { useLoadedRangesStore } from "@/components/review/stores/loaded-ranges-store";
import { LOADED_RANGES, VIDEOS_ON_SCREEN, type LoadedRangesMessage, type VideosOnScreenMessage } from "@/lib/url";

function serviceWorkerEnabled(): boolean {
    // Browsers expose service workers in a secure context (https, localhost).
    return window.isSecureContext;
}

export function ServiceWorkerRegistrar() {
    useEffect(() => {
        const registerOrUnregister = async () => {
            if (serviceWorkerEnabled()) {
                await navigator.serviceWorker.register("/service-worker.js");
                return;
            }

            const registration = await navigator.serviceWorker.getRegistration();

            await registration?.unregister();
        };

        if (!("serviceWorker" in navigator)) {
            return;
        }

        // The page works without the service worker, so a failure is only logged.
        registerOrUnregister().catch((error) => console.warn("service worker registration failed", error));

        const postVideosOnScreen = () => {
            const controller = navigator.serviceWorker.controller;

            const videoUrls = [...document.querySelectorAll("video")]
                // An element whose src was removed keeps its last currentSrc.
                .filter((video) => video.networkState !== HTMLMediaElement.NETWORK_EMPTY)
                .map((video) => video.currentSrc)
                .filter((videoUrl) => videoUrl !== "");

            const message: VideosOnScreenMessage = { type: VIDEOS_ON_SCREEN, videoUrls };

            useLoadedRangesStore.getState().keepVideos(videoUrls);
            controller?.postMessage(message);
        };

        const receiveLoadedRanges = (event: MessageEvent) => {
            const { type, videoUrl, ranges } = (event.data ?? {}) as Partial<LoadedRangesMessage>;

            if (type === LOADED_RANGES && videoUrl !== undefined && ranges !== undefined) {
                useLoadedRangesStore.getState().setRanges(videoUrl, ranges);
            }
        };

        // The browser stops a service worker after about 30 seconds without events, which loses what it loaded.
        const KEEP_AWAKE_INTERVAL_MS = 20_000;
        const keepAwake = window.setInterval(postVideosOnScreen, KEEP_AWAKE_INTERVAL_MS);

        // Media events do not bubble, so they are caught in the capture phase.
        document.addEventListener("loadstart", postVideosOnScreen, true);
        document.addEventListener("emptied", postVideosOnScreen, true);
        navigator.serviceWorker.addEventListener("message", receiveLoadedRanges);

        return () => {
            window.clearInterval(keepAwake);
            document.removeEventListener("loadstart", postVideosOnScreen, true);
            document.removeEventListener("emptied", postVideosOnScreen, true);
            navigator.serviceWorker.removeEventListener("message", receiveLoadedRanges);
        };
    }, []);

    return null;
}
