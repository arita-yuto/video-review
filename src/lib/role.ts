export const ROLES = ["guest", "viewer", "admin"] as const;

export type Role = typeof ROLES[number];

// Roles an admin can hand out. A guest role comes from logging in as one, never from assignment.
export const ASSIGNABLE_ROLES = ["viewer", "admin"] as const satisfies readonly Role[];

export type AssignableRole = typeof ASSIGNABLE_ROLES[number];

export const PERMISSIONS = ["videos:review", "team:use", "videos:manage", "admin:access"] as const;

export type Permission = typeof PERMISSIONS[number];

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
    guest: ["videos:review"],
    viewer: ["videos:review", "team:use"],
    admin: ["videos:review", "team:use", "videos:manage", "admin:access"],
};

export function hasPermission(role: Role, permission: Permission): boolean {
    // A value outside ROLES can arrive typed as a Role and has no permissions.
    return Object.hasOwn(ROLE_PERMISSIONS, role) && ROLE_PERMISSIONS[role].includes(permission);
}

export function isGuest(role: Role): boolean {
    return role === "guest";
}   

export function isViewer(role: Role): boolean {
    return role === "viewer";
}   

export function isAdmin(role: Role): boolean {
    return role === "admin";
}   

// The author or an admin may change the text, the issue and delete.
export function canEditComment(comment: { userId: string | null }, role: Role, userId: string | null): boolean {
    return isAdmin(role) || (comment.userId !== null && comment.userId === userId);
}
