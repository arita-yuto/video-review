import { VideoReadAhead } from "./video-read-ahead";
import type { WorkerService } from "./worker-service";

declare const self: ServiceWorkerGlobalScope;

class ServiceWorkerHost {
    constructor(
        private readonly globalScope: ServiceWorkerGlobalScope,
        private readonly services: WorkerService[],
    ) {}

    start(): void {
        // Take control of the open pages at once, so a new version does not wait for a reload.
        this.globalScope.addEventListener("install", (event) => {
            event.waitUntil(this.globalScope.skipWaiting());
        });

        this.globalScope.addEventListener("activate", (event) => {
            event.waitUntil(this.globalScope.clients.claim());
        });

        this.globalScope.addEventListener("fetch", (event) => {
            const service = this.services.find((candidate) => candidate.handles(event.request));

            // Without respondWith the browser handles the request itself.
            if (service) {
                event.respondWith(service.respond(event.request));
            }
        });
    }
}

new ServiceWorkerHost(self, [new VideoReadAhead(self.location.origin)]).start();
