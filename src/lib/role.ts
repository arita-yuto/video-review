export const ROLES = ["guest", "viewer", "admin"] as const;

export type Role = typeof ROLES[number];

// Roles an admin can hand out. A guest role comes from logging in as one, never from assignment.
export type AssignableRole = Exclude<Role, "guest">;

export const PERMISSIONS = ["videos:review", "team:use", "videos:manage", "comments:manage", "super:admin"] as const;

export type Permission = typeof PERMISSIONS[number];

// The author or a holder of comments:manage on the comment's video may change the text, the issue and delete.
export function canEditComment(comment: { userId: string | null }, videoPermissions: readonly Permission[], userId: string | null): boolean {
    return videoPermissions.includes("comments:manage") || (comment.userId !== null && comment.userId === userId);
}
