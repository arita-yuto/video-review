import { signToken, tokenClaims } from "@/server/lib/token";
import { findRoles } from "@/server/lib/roles/find-roles";
import { roleAccess } from "@/server/lib/videos/role-scope";
import { LoginRequest, LoginResponse } from "@/lib/auth-types"
import { v4 as uuidv4 } from 'uuid';

export async function loginAsGuest(c: LoginRequest): Promise<LoginResponse> {
    const claims = await tokenClaims({ id: uuidv4(), displayName: c.displayName, provider: "guest" });

    return {
        token: await signToken(claims),
        ...roleAccess(await findRoles(claims.roles)),
        displayName: c.displayName,
        id: claims.id,
        provider: "guest",
    }
};