import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { JobStatus, Prisma, ProcessingStepKind } from "@prisma/client";
import { NEW_REVISION_STEP_KINDS, prisma } from "../../../integrations/video-processing/core";

const MIGRATION = fs.readFileSync(
    path.join(process.cwd(), "prisma/migrations/20261217100001_queue_probe_steps/migration.sql"),
    "utf-8",
);

type Seed = { jobStatus: JobStatus; revisionDeleted?: boolean; videoDeleted?: boolean; withProbe?: boolean };

async function createJob(tx: Prisma.TransactionClient, seed: Seed): Promise<string> {
    const video = await tx.video.create({
        data: { id: randomUUID(), title: "queue-probe-steps", folderKey: "queue-probe-steps", deleted: seed.videoDeleted ?? false },
    });
    const revision = await tx.videoRevision.create({
        data: {
            videoId: video.id,
            revision: 1,
            filePath: `queue-probe-steps/${video.id}/1.mp4`,
            deleted: seed.revisionDeleted ?? false,
            processingJob: {
                create: {
                    status: seed.jobStatus,
                    steps: {
                        create: seed.withProbe
                            ? [{ kind: ProcessingStepKind.downscaled, status: JobStatus.succeeded }, { kind: ProcessingStepKind.probe, status: JobStatus.succeeded }]
                            : [{ kind: ProcessingStepKind.downscaled, status: JobStatus.succeeded }],
                    },
                },
            },
        },
        include: { processingJob: true },
    });

    return revision.processingJob!.id;
}

function probeSteps(tx: Prisma.TransactionClient, jobId: string) {
    return tx.videoProcessingStep.findMany({ where: { jobId, kind: ProcessingStepKind.probe }, select: { status: true } });
}

class Rollback extends Error {}

// Rolled back, so other test files never see the pending steps the migration adds to their jobs.
async function inRolledBackTransaction(work: (tx: Prisma.TransactionClient) => Promise<void>): Promise<void> {
    await prisma().$transaction(async (tx) => {
        await work(tx);
        throw new Rollback();
    }).catch((e) => {
        if (!(e instanceof Rollback)) {
            throw e;
        }
    });
}

describe("queue_probe_steps migration", () => {
    afterAll(async () => {
        await prisma().$disconnect();
    });

    it("queues one pending probe step for each succeeded job of a live revision", async () => {
        await inRolledBackTransaction(async (tx) => {
            const job = await createJob(tx, { jobStatus: JobStatus.succeeded });

            await tx.$executeRawUnsafe(MIGRATION);

            expect(await probeSteps(tx, job)).toEqual([{ status: JobStatus.pending }]);
        });
    });

    it("queues one for failed and still running jobs too, which can still play", async () => {
        await inRolledBackTransaction(async (tx) => {
            const failed = await createJob(tx, { jobStatus: JobStatus.failed });
            const running = await createJob(tx, { jobStatus: JobStatus.running });

            await tx.$executeRawUnsafe(MIGRATION);

            expect(await probeSteps(tx, failed)).toEqual([{ status: JobStatus.pending }]);
            expect(await probeSteps(tx, running)).toEqual([{ status: JobStatus.pending }]);
        });
    });

    it("skips deleted revisions and videos", async () => {
        await inRolledBackTransaction(async (tx) => {
            const deletedRevision = await createJob(tx, { jobStatus: JobStatus.succeeded, revisionDeleted: true });
            const deletedVideo = await createJob(tx, { jobStatus: JobStatus.succeeded, videoDeleted: true });

            await tx.$executeRawUnsafe(MIGRATION);

            expect(await probeSteps(tx, deletedRevision)).toEqual([]);
            expect(await probeSteps(tx, deletedVideo)).toEqual([]);
        });
    });

    it("leaves a job that already has a probe step as it is", async () => {
        await inRolledBackTransaction(async (tx) => {
            const job = await createJob(tx, { jobStatus: JobStatus.succeeded, withProbe: true });

            await tx.$executeRawUnsafe(MIGRATION);

            expect(await probeSteps(tx, job)).toEqual([{ status: JobStatus.succeeded }]);
        });
    });
});

describe("NEW_REVISION_STEP_KINDS", () => {
    it("gives a new revision every step kind", () => {
        expect(new Set(NEW_REVISION_STEP_KINDS)).toEqual(new Set(Object.values(ProcessingStepKind)));
    });
});
