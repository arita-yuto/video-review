// A report built before a video element changed its source can arrive after the first request for the new source.
export const REQUEST_GRACE_MS = 10_000;

export class ClientVideos {
    // A client has no entry until its first report.
    private readonly onScreen = new Map<string, string[]>();
    // Each client's requested videos with the time of the request, the most recently requested last.
    private readonly requests = new Map<string, Map<string, number>>();

    get clientIds(): string[] {
        return [...new Set([...this.onScreen.keys(), ...this.requests.keys()])];
    }

    request(clientId: string, videoUrl: string, now: number): void {
        const requests = this.requests.get(clientId) ?? new Map<string, number>();

        requests.delete(videoUrl);
        requests.set(videoUrl, now);
        this.requests.set(clientId, requests);

        for (const requestedUrl of [...requests.keys()]) {
            if (!this.requestKeeps(clientId, requestedUrl, now)) {
                requests.delete(requestedUrl);
            }
        }
    }

    report(clientId: string, videoUrls: string[]): void {
        this.onScreen.set(clientId, videoUrls);
    }

    release(clientIds: string[]): void {
        for (const clientId of clientIds) {
            this.onScreen.delete(clientId);
            this.requests.delete(clientId);
        }
    }

    onScreenClientIds(videoUrl: string): string[] {
        return [...this.onScreen.keys()].filter((clientId) => this.onScreen.get(clientId)?.includes(videoUrl));
    }

    isKept(videoUrl: string, now: number): boolean {
        return this.clientIds.some((clientId) => {
            const onScreen = this.onScreen.get(clientId) ?? [];

            return onScreen.includes(videoUrl) || this.requestKeeps(clientId, videoUrl, now);
        });
    }

    private requestKeeps(clientId: string, videoUrl: string, now: number): boolean {
        const requests = this.requests.get(clientId);
        const requestTime = requests?.get(videoUrl);

        if (!requests || requestTime === undefined) {
            return false;
        }

        // Without a report nothing says when this client leaves a video, so its latest requests stand for the screen.
        if (!this.onScreen.has(clientId)) {
            // The compare screen plays two videos at once.
            const KEPT_VIDEOS_PER_CLIENT = 2;

            return [...requests.keys()].slice(-KEPT_VIDEOS_PER_CLIENT).includes(videoUrl);
        }

        return now - requestTime < REQUEST_GRACE_MS;
    }
}
