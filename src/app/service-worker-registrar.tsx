"use client";

import { useEffect } from "react";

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
    }, []);

    return null;
}
