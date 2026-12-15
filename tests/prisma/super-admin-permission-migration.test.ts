import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "@/server/lib/db";

type RoleRow = { name: string; permissions: string[]; allFolders: boolean; folders: string[] };

class Rollback extends Error {}

function migrationStatements() {
    const sql = readFileSync(path.resolve("prisma/migrations/20261215100000_super_admin_permission/migration.sql"), "utf8");

    return sql
        .split("\n")
        .filter(line => !line.trimStart().startsWith("--"))
        .join("\n")
        .split(";")
        .map(statement => statement.trim())
        .filter(statement => statement !== "");
}

describe("the super_admin_permission migration", () => {
    let afterFirstRun: RoleRow[] = [];
    let afterSecondRun: RoleRow[] = [];

    beforeAll(async () => {
        const schema = `super_admin_${randomUUID().replaceAll("-", "")}`;

        // The migration runs on a copy of the Role table in its own schema, and the transaction is rolled back.
        await prisma.$transaction(async (tx) => {
            const readRoles = () => tx.$queryRawUnsafe<RoleRow[]>(`SELECT "name", "permissions", "allFolders", "folders" FROM "Role" ORDER BY "name"`);
            const migrate = async () => {
                for (const statement of migrationStatements()) {
                    await tx.$executeRawUnsafe(statement);
                }
            };

            await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
            await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
            await tx.$executeRawUnsafe(`CREATE TABLE "Role" (LIKE public."Role" INCLUDING ALL)`);
            await tx.$executeRawUnsafe(`
                INSERT INTO "Role" ("id", "name", "permissions", "allFolders", "folders") VALUES
                    ('role-admin', 'admin', ARRAY['videos:review', 'team:use', 'videos:manage', 'admin:access'], true, ARRAY[]::text[]),
                    ('role-lead', 'lead', ARRAY['videos:review', 'admin:access', 'videos:manage'], false, ARRAY['projectA'])
            `);

            await migrate();
            afterFirstRun = await readRoles();

            await migrate();
            afterSecondRun = await readRoles();

            throw new Rollback();
        }).catch((e) => {
            if (!(e instanceof Rollback)) {
                throw e;
            }
        });
    });

    it("gives the built-in admin role super:admin beside what it already held", () => {
        expect(afterFirstRun.find((role) => role.name === "admin")).toEqual({
            name: "admin",
            permissions: ["videos:review", "team:use", "videos:manage", "admin:access", "super:admin"],
            allFolders: true,
            folders: [],
        });
    });

    it("leaves a custom role that holds admin:access exactly as it was", () => {
        expect(afterFirstRun.find((role) => role.name === "lead")).toEqual({
            name: "lead",
            permissions: ["videos:review", "admin:access", "videos:manage"],
            allFolders: false,
            folders: ["projectA"],
        });
    });

    it("does not add super:admin again when it runs a second time", () => {
        expect(afterFirstRun).toHaveLength(2);
        expect(afterSecondRun).toEqual(afterFirstRun);
    });
});
