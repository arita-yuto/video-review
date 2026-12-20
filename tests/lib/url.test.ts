import { describe, expect, it } from "vitest";
import { createOpenSceneLink, parseLoginReturnUrl } from "@/lib/url";

const search = (returnUrl: string) => `?returnUrl=${encodeURIComponent(returnUrl)}`;

describe("login return URL", () => {
    it("goes back to the page of this app that sent the viewer to the login", () => {
        expect(parseLoginReturnUrl(search("/video-review/review/abc?join=1"))).toBe("/video-review/review/abc?join=1");
    });

    it("falls back to the list for anything that would leave the site", () => {
        expect(parseLoginReturnUrl(search("//evil.com"))).toBe("/video-review/review");
        expect(parseLoginReturnUrl(search("/\\evil.com"))).toBe("/video-review/review");
        expect(parseLoginReturnUrl(search("https://evil.com"))).toBe("/video-review/review");
    });
});

describe("open scene link", () => {
    it("fills the video id in a template that has the scene path appended rather than placed", () => {
        expect(createOpenSceneLink("editor://open/{videoId}/", "Assets/A.unity", "vid1")).toBe("editor://open/vid1/Assets/A.unity");
    });
});
