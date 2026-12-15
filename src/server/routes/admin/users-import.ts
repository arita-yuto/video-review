import { createRoute, z } from "@hono/zod-openapi";
import bcrypt from "bcrypt";
import { createRouter } from "@/server/lib/openapi/router";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { CSV_ERROR_CODES, csvValues, defineCsv, readCsv, validateCsv, type CsvError } from "@/server/lib/csv-import";
import { allRoles } from "@/server/lib/roles/find-roles";
import { setUserRoles, userRolesSelect } from "@/server/lib/roles/user-roles";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-types";
import { revokeSubjectSessions } from "@/server/lib/login/auth-session";

const userCsv = defineCsv({
    id: { schema: z.string(), unique: true },
    name: { schema: z.string(), required: true },
    email: { schema: z.email(), unique: true },
    pass: { schema: z.string().min(MIN_PASSWORD_LENGTH), trim: false },
    // Role names separated by commas.
    role: { schema: z.string().transform(cell => cell.split(",").map(name => name.trim()).filter(name => name !== "")) },
    active: { schema: z.enum(["true", "false"]) },
});

const USER_ERROR_CODES = ["unknownId", "selfChange", "emailTaken"] as const;

type ImportError = CsvError<typeof CSV_ERROR_CODES[number] | typeof USER_ERROR_CODES[number]>;

const ImportBody = z.object({
    csv: z.string(),
});

const ImportErrorsResponse = z.object({
    errors: z.array(z.object({
        line: z.number().nullable(),
        column: z.string().nullable(),
        code: z.enum([...CSV_ERROR_CODES, ...USER_ERROR_CODES]),
        params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
    })),
});

export const usersImportRouter = createRouter()
    .openapi(createRoute({
        method: "post",
        summary: "Create and update users from a CSV file",
        description: [
            "A row with an id updates that user and an empty cell keeps its value; a row without one creates a user.",
            "The role column holds role names separated by commas; a new user without one becomes a viewer.",
            "Applies every row or none. On a problem, lists each one with its row (the header is row 1), column and reason.",
        ].join(" "),
        path: "/",
        request: {
            body: {
                content: {
                    "application/json": {
                        schema: ImportBody,
                    },
                },
            },
        },
        responses: {
            200: {
                description: "Every row was applied; updated counts only the users that changed",
                content: {
                    "application/json": {
                        schema: z.object({ created: z.number(), updated: z.number() }),
                    },
                },
            },
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
            409: errorResponse("The last admin cannot lose the admin role; nothing was changed"),
            422: {
                description: "Nothing was changed",
                content: {
                    "application/json": {
                        schema: ImportErrorsResponse,
                    },
                },
            },
        },
    }), async (c) => {
        const db = c.get("db");
        const auth = c.get("auth");
        const selfId = auth.type === "jwt" ? auth.decoded.id : undefined;
        const { csv } = c.req.valid("json");

        const { records, errors: readErrors } = readCsv(userCsv, csv);
        const errors: ImportError[] = [...readErrors, ...validateCsv(userCsv, records)];

        // Only password users are exported, so an id of anyone else reads as unknown.
        const existing = await db.user.findMany({
            where: {
                id: { in: records.map(r => r.cells.id).filter(id => id !== "") },
                identities: { some: { provider: "password" } },
            },
            select: { id: true, email: true, displayName: true, active: true, ...userRolesSelect },
        });
        const existingById = new Map(existing.map(u => [u.id, u]));

        // setUserRoles refuses the guest role.
        const assignableRoles = (await allRoles()).filter((role) => role.name !== "guest");
        const roleIds = new Map(assignableRoles.map((role) => [role.name, role.id]));
        const roleNames = (cell: string) => userCsv.role.schema.parse(cell);
        const holdsRoles = (user: { roles: { name: string }[] }, names: string[]) =>
            user.roles.length === new Set(names).size && user.roles.every(role => names.includes(role.name));

        for (const { line, cells } of records) {
            const names = roleNames(cells.role);
            if (cells.role !== "" && (names.length === 0 || names.some(name => !roleIds.has(name)))) {
                errors.push({ line, column: "role", code: "notOneOf", params: { values: [...roleIds.keys()].join(", ") } });
            }

            if (cells.id === "") {
                if (cells.email === "") errors.push({ line, column: "email", code: "required" });
                if (cells.pass === "") errors.push({ line, column: "pass", code: "required" });
                continue;
            }

            const user = existingById.get(cells.id);
            if (!user) {
                errors.push({ line, column: "id", code: "unknownId" });
                continue;
            }

            // The same guards as the Users tab: an admin cannot demote, disable or reset themselves here.
            if (user.id === selfId) {
                if (cells.role !== "" && !holdsRoles(user, roleNames(cells.role))) {
                    errors.push({ line, column: "role", code: "selfChange" });
                }

                if (cells.active !== "" && cells.active !== String(user.active)) errors.push({ line, column: "active", code: "selfChange" });
                if (cells.pass !== "") errors.push({ line, column: "pass", code: "selfChange" });
            }
        }

        const holders = await db.user.findMany({
            where: { email: { in: records.map(r => r.cells.email).filter(email => email !== "") } },
            select: { id: true, email: true },
        });
        const holderByEmail = new Map(holders.map(u => [u.email, u.id]));
        for (const { line, cells } of records) {
            const holder = holderByEmail.get(cells.email);
            if (holder !== undefined && holder !== cells.id) errors.push({ line, column: "email", code: "emailTaken" });
        }

        if (errors.length > 0) {
            errors.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
            return c.json({ errors }, 422);
        }

        const rows = await Promise.all(records.map(async record => {
            const row = csvValues(userCsv, record);
            return { ...row, hash: row.pass === undefined ? undefined : await bcrypt.hash(row.pass, 10) };
        }));

        const creates = rows.filter(row => !row.id);

        const updates = rows
            .filter(row => row.id)
            .map(row => {
                const user = existingById.get(row.id!)!;
                return {
                    user,
                    hash: row.hash,
                    // An empty role cell keeps the roles the user holds.
                    roles: row.role === undefined || holdsRoles(user, row.role) ? undefined : row.role,
                    next: {
                        displayName: row.name,
                        email: row.email ?? user.email,
                        active: row.active === undefined ? user.active : row.active === "true",
                    },
                };
            })
            .filter(({ user, hash, roles, next }) => hash !== undefined
                || roles !== undefined
                || next.displayName !== user.displayName
                || next.email !== user.email
                || next.active !== user.active);

        const idsOfRoles = (names: string[]) => names.map(name => roleIds.get(name)!);

        await db.$transaction(async (tx) => {
            for (const row of creates) {
                const created = await tx.user.create({
                    data: {
                        email: row.email,
                        displayName: row.name,
                        roles: { connect: { name: "viewer" } },
                        active: row.active !== "false",
                        identities: {
                            create: {
                                provider: "password",
                                providerUid: row.email!,
                                secretHash: row.hash,
                            },
                        },
                    },
                    select: { id: true },
                });

                if (row.role !== undefined) {
                    await setUserRoles(created.id, idsOfRoles(row.role), tx);
                }
            }

            for (const { user, hash, roles, next } of updates) {
                await tx.user.update({ where: { id: user.id }, data: next });

                if (roles !== undefined) {
                    await setUserRoles(user.id, idsOfRoles(roles), tx);
                }

                // The password login finds the user by this copy of the email.
                if (next.email !== user.email) {
                    await tx.identity.updateMany({
                        where: { userId: user.id, provider: "password" },
                        data: { providerUid: next.email! },
                    });
                }

                if (hash !== undefined) {
                    await tx.identity.updateMany({
                        where: { userId: user.id, provider: "password" },
                        data: { secretHash: hash },
                    });
                }
            }
        });

        for (const { user, hash, next } of updates) {
            if (hash !== undefined || !next.active) {
                await revokeSubjectSessions(user.id);
            }
        }

        return c.json({ created: creates.length, updated: updates.length }, 200);
    });
