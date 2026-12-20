import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "@/server/lib/db";

type RoleRow = { name: string; permissions: string[]; allFolders: boolean; folders: string[] };
type UserRow = { email: string; roles: string[] };

class Rollback extends Error {}

function migrationStatements() {
    const sql = readFileSync(path.resolve("prisma/migrations/20261212174646_add_roles/migration.sql"), "utf8");

    return sql
        .split("\n")
        .filter(line => !line.trimStart().startsWith("--"))
        .join("\n")
        .split(";")
        .map(statement => statement.trim())
        .filter(statement => statement !== "");
}

describe("the add_roles migration", () => {
    let roles: RoleRow[] = [];
    let users: UserRow[] = [];

    beforeAll(async () => {
        const schema = `add_roles_${randomUUID().replaceAll("-", "")}`;

        // The migration runs on a copy of the User table in its own schema, and the transaction is rolled back.
        await prisma.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
            await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
            await tx.$executeRawUnsafe(`CREATE TABLE "User" (LIKE public."User" INCLUDING ALL)`);
            await tx.$executeRawUnsafe(`
                INSERT INTO "User" ("id", "email", "role", "displayName") VALUES
                    ('user-admin', 'admin@example.com', 'admin', 'Admin'),
                    ('user-viewer', 'viewer@example.com', 'viewer', 'Viewer'),
                    ('user-editor', 'editor@example.com', 'editor', 'Editor')
            `);

            for (const statement of migrationStatements()) {
                await tx.$executeRawUnsafe(statement);
            }

            roles = await tx.$queryRawUnsafe<RoleRow[]>(`SELECT "name", "permissions", "allFolders", "folders" FROM "Role" ORDER BY "name"`);
            users = await tx.$queryRawUnsafe<UserRow[]>(`
                SELECT u."email", array_remove(array_agg(r."name" ORDER BY r."name"), NULL) AS "roles"
                FROM "User" u
                LEFT JOIN "_RoleToUser" x ON x."B" = u."id"
                LEFT JOIN "Role" r ON r."id" = x."A"
                GROUP BY u."email"
                ORDER BY u."email"
            `);

            throw new Rollback();
        }).catch((e) => {
            if (!(e instanceof Rollback)) {
                throw e;
            }
        });
    });

    it("links every existing user to the role its role column names, and to viewer when it names none", () => {
        expect(users).toEqual([
            { email: "admin@example.com", roles: ["admin"] },
            { email: "editor@example.com", roles: ["viewer"] },
            { email: "viewer@example.com", roles: ["viewer"] },
        ]);
    });

    it("inserts the built-in roles with today's permissions", () => {
        expect(roles).toEqual([
            { name: "admin", permissions: ["videos:review", "team:use", "videos:manage", "admin:access"], allFolders: true, folders: [] },
            { name: "guest", permissions: ["videos:review"], allFolders: false, folders: [] },
            { name: "viewer", permissions: ["videos:review", "team:use"], allFolders: true, folders: [] },
        ]);
    });
});
