import { describe, expect, it } from "vitest";
import { adjacentByTime } from "@/lib/comment-nav";

const comments = [
    { id: "c", time: 12 },
    { id: "a", time: 2 },
    { id: "b", time: 5.5 },
    { id: "b2", time: 5.5 },
];

describe("adjacentByTime", () => {
    it("finds the next and the previous comment, in any order", () => {
        expect(adjacentByTime(comments, 3, 1)?.time).toBe(5.5);
        expect(adjacentByTime(comments, 3, -1)?.id).toBe("a");
    });

    it("moves past every comment at the current time", () => {
        expect(adjacentByTime(comments, 5.5, 1)?.id).toBe("c");
        expect(adjacentByTime(comments, 5.5, -1)?.id).toBe("a");
    });

    it("treats a time a hair off a comment as on it", () => {
        expect(adjacentByTime(comments, 5.4999, 1)?.id).toBe("c");
        expect(adjacentByTime(comments, 2.0001, -1)).toBeNull();
    });

    it("gives nothing past the last or before the first of several comments", () => {
        expect(adjacentByTime(comments, 12, 1)).toBeNull();
        expect(adjacentByTime(comments, 1, -1)).toBeNull();
        expect(adjacentByTime([], 1, 1)).toBeNull();
    });

    it("reaches a single comment from anywhere, with either key", () => {
        const one = [{ id: "only", time: 11.5 }];
        expect(adjacentByTime(one, 3, -1)?.id).toBe("only");
        expect(adjacentByTime(one, 20, 1)?.id).toBe("only");
        expect(adjacentByTime(one, 11.5, 1)?.id).toBe("only");
    });

    it("counts several comments at one moment as a single comment", () => {
        const together = [{ id: "x", time: 7 }, { id: "y", time: 7 }];
        expect(adjacentByTime(together, 20, 1)?.time).toBe(7);
    });
});
