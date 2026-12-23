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
                event.respondWith(service.respond(event.request, event.clientId));
            }
        });

        this.globalScope.addEventListener("message", (event) => {
            const { source, data } = event;

            if (source instanceof Client) {
                event.waitUntil(Promise.all(this.services.map((service) => service.receive?.(data, source.id))));
            }
        });
    }
}

const listLiveClients = async () => {
    // A client missing from this list loses its videos, so the list is the widest one.
    const clients = await self.clients.matchAll({ includeUncontrolled: true, type: "all" });

    return clients.map((client) => client.id);
};

const postToClient = async (clientId: string, message: unknown) => {
    const client = await self.clients.get(clientId);

    client?.postMessage(message);
};

new ServiceWorkerHost(self, [new VideoReadAhead(self.location.origin, listLiveClients, postToClient)]).start();
