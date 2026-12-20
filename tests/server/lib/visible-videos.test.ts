import { describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

type Hook = (params: { model: string; operation: string; args: object; query: (args: object) => unknown }) => Promise<unknown>;

const prismaMock = vi.hoisted(() => ({
    hook: undefined as Hook | undefined,
    $extends(extension: { query: { $allModels: { $allOperations: Hook } } }) {
        this.hook = extension.query.$allModels.$allOperations;
        return this;
    },
}));

vi.mock("@/server/lib/db", () => ({ prisma: prismaMock }));

import { scopedDb } from "@/server/lib/videos/visible-videos";
import { jwtCaller } from "@tests/mocks/authorize";

function modelsOwnedByVideo(): string[] {
    const owned = new Set(["Video"]);
    let grew = true;

    while (grew) {
        grew = false;

        for (const model of Prisma.dmmf.datamodel.models) {
            const pointsAtOwned = model.fields.some((field) => (field.relationFromFields ?? []).length > 0 && owned.has(field.type));

            if (pointsAtOwned && !owned.has(model.name)) {
                owned.add(model.name);
                grew = true;
            }
        }
    }

    return [...owned];
}

describe("scopedDb for a guest", () => {
    it("narrows the reads of every model that belongs to a video", async () => {
        scopedDb(jwtCaller("guest", { id: "guest-1" }), "videos:review");
        const hook = prismaMock.hook as Hook;
        const notNarrowed: string[] = [];

        for (const model of modelsOwnedByVideo()) {
            const query = vi.fn();
            await hook({ model, operation: "findMany", args: {}, query });
            const where = query.mock.calls[0][0].where as { AND?: unknown[] } | undefined;

            if (where?.AND?.length !== 1 || !JSON.stringify(where.AND[0]).includes("\"guestVisible\":true")) {
                notNarrowed.push(model);
            }
        }

        expect(notNarrowed).toEqual([]);
    });
});
