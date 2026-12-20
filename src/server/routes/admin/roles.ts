import { createRoute, z } from "@hono/zod-openapi";
import { createRouter } from "@/server/lib/openapi/router";
import { errorResponse } from "@/server/lib/openapi/error-response";
import { createRole, deleteRole, listRoles, updateRole } from "@/server/lib/roles/role-definitions";
import { MAX_FOLDER_KEY_LENGTH, trimTrailingSlashes } from "@/lib/folder-path";
import { PERMISSIONS } from "@/lib/role";

const MAX_ROLE_NAME_LENGTH = 50;

const FolderPath = z.string().trim().max(MAX_FOLDER_KEY_LENGTH).transform(trimTrailingSlashes).pipe(z.string().min(1));

const CreateRoleBody = z.object({
    name: z.string().trim().min(1).max(MAX_ROLE_NAME_LENGTH)
        .refine((name) => !name.includes(","), "must not contain a comma"),
    permissions: z.array(z.enum(PERMISSIONS))
        .refine((permissions) => permissions.includes("videos:review"), "must include videos:review")
        .refine((permissions) => !permissions.includes("super:admin"), "super:admin belongs to the built-in admin role only")
        .transform((permissions) => PERMISSIONS.filter((permission) => permissions.includes(permission))),
    allFolders: z.boolean(),
    folders: z.array(FolderPath),
    exactFolders: z.array(FolderPath),
});

const UpdateRoleBody = CreateRoleBody.partial();

const RoleParams = z.object({
    id: z.string(),
});

const DeleteRoleQuery = z.object({
    destinationRoleId: z.string().min(1).optional(),
});

const RoleResponse = z.object({
    id: z.string(),
    name: z.string(),
    permissions: z.array(z.string()),
    allFolders: z.boolean(),
    folders: z.array(z.string()),
    exactFolders: z.array(z.string()),
    builtIn: z.boolean(),
    userCount: z.number(),
});

export const rolesRouter = createRouter()
    .openapi(createRoute({
        method: "get",
        summary: "List roles",
        description: "Lists the built-in roles first (admin, viewer, guest), then the custom roles by creation time.",
        path: "/",
        responses: {
            200: {
                description: "Every role with the number of users who hold it",
                content: {
                    "application/json": {
                        schema: z.object({ roles: z.array(RoleResponse) }),
                    },
                },
            },
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
        },
    }), async (c) => {
        return c.json({ roles: await listRoles() }, 200);
    })
    .openapi(createRoute({
        method: "post",
        summary: "Create a role",
        description: "A role limited to folders may only name folders that exist: a video's folder or a parent of one.",
        path: "/",
        request: {
            body: {
                content: {
                    "application/json": {
                        schema: CreateRoleBody,
                    },
                },
            },
        },
        responses: {
            200: {
                description: "The created role",
                content: {
                    "application/json": {
                        schema: RoleResponse,
                    },
                },
            },
            400: errorResponse("Invalid name or permissions, or a folder that does not exist"),
            401: errorResponse("Unauthorized"),
            403: errorResponse("Forbidden"),
            409: errorResponse("A role with this name already exists"),
        },
    }), async (c) => {
        const role = await createRole(c.req.valid("json"));

        return c.json(role, 200);
    })
    .openapi(createRoute({
        method: "patch",
        summary: "Update a role",
        description: [
            "Changes the fields that are sent and keeps the others.",
            "A stored folder that no longer exists is removed from the role.",
        ].join(" "),
        path: "/{id}",
        request: {
            params: RoleParams,
            body: {
                content: {
                    "application/json": {
                        schema: UpdateRoleBody,
                    },
                },
            },
        },
        responses: {
            200: {
                description: "The updated role",
                content: {
                    "application/json": {
                        schema: RoleResponse,
                    },
                },
            },
            400: errorResponse("Invalid name or permissions, or a new folder that does not exist"),
            401: errorResponse("Unauthorized"),
            403: errorResponse("A built-in role cannot be changed"),
            404: errorResponse("Role not found"),
            409: errorResponse("A role with this name already exists"),
        },
    }), async (c) => {
        const { id } = c.req.valid("param");

        const role = await updateRole(id, c.req.valid("json"));

        return c.json(role, 200);
    })
    .openapi(createRoute({
        method: "delete",
        summary: "Delete a role",
        description: [
            "A role that users hold is deleted only with `destinationRoleId`, the id of the role its users get instead.",
            "`destinationRoleId` cannot be the deleted role, the guest role or the admin role.",
        ].join(" "),
        path: "/{id}",
        request: {
            params: RoleParams,
            query: DeleteRoleQuery,
        },
        responses: {
            200: {
                description: "The role was deleted",
                content: {
                    "application/json": {
                        schema: z.object({ success: z.boolean() }),
                    },
                },
            },
            400: errorResponse("`destinationRoleId` is not a role users can move to"),
            401: errorResponse("Unauthorized"),
            403: errorResponse("A built-in role cannot be deleted"),
            404: errorResponse("Role not found"),
            409: errorResponse("A user holds the role and `destinationRoleId` is missing"),
        },
    }), async (c) => {
        const { id } = c.req.valid("param");
        const { destinationRoleId } = c.req.valid("query");

        await deleteRole(id, destinationRoleId);

        return c.json({ success: true }, 200);
    });
