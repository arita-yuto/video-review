import "server-only";
import { z } from "@hono/zod-openapi";
import { env } from "@/server/lib/env";
import { getSetting, saveSetting } from "@/server/lib/settings";
import { defineIntegration, HttpUrlSchema, TestResultSchema } from "@/server/lib/integrations/define";
import { getConfig } from "@/server/lib/integrations/store";
import { createVCSProvider } from "@/server/lib/vcs/factory";
import type { VCSProvider } from "@/server/lib/vcs/provider";

export const VCS_PROVIDERS = ["github", "gitlab"] as const;
export type VCSProviderName = (typeof VCS_PROVIDERS)[number];
export const VCSProviderSchema = z.enum(VCS_PROVIDERS);

// env holds one provider's settings; they only count for the provider env names.
const fromEnv = (provider: VCSProviderName, value: () => string | undefined) => () =>
    env.VCS_PROVIDER === provider ? value() : undefined;

async function gitHubGet(path: string, token: string) {
    return fetch(`https://api.github.com${path}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(10_000),
    });
}

// GitHub's API host is fixed, so nothing here decides where the token goes.
export const vcsGitHub = defineIntegration({
    name: "vcs-github",
    fields: {
        owner: { kind: "plain", env: fromEnv("github", () => env.VCS_GITHUB_OWNER) },
        repo: { kind: "plain", env: fromEnv("github", () => env.VCS_GITHUB_REPO) },
        token: { kind: "secret", env: fromEnv("github", () => env.VCS_GITHUB_TOKEN) },
        branch: { kind: "plain", env: fromEnv("github", () => env.VCS_BRANCH) },
    },
    testSchema: TestResultSchema,
    check: () => true,
    canTest: ({ owner, repo, token }) => !!owner && !!repo && !!token,
    test: async ({ owner, repo, token, branch }) => {
        const repoPath = `/repos/${encodeURIComponent(owner!)}/${encodeURIComponent(repo!)}`;
        try {
            const res = await gitHubGet(repoPath, token!);
            if (!res.ok) return { ok: false, error: `github answered ${res.status} for ${owner}/${repo}` };

            if (branch) {
                const found = await gitHubGet(`${repoPath}/branches/${encodeURIComponent(branch)}`, token!);
                if (!found.ok) return { ok: false, error: `github answered ${found.status} for branch ${branch}` };
            }
            return { ok: true };
        } catch {
            return { ok: false, error: "github could not be reached" };
        }
    },
});

async function gitLabGet(baseUrl: string, path: string, token: string) {
    return fetch(`${baseUrl}/api/v4${path}`, {
        headers: { "PRIVATE-TOKEN": token },
        signal: AbortSignal.timeout(10_000),
    });
}

export const vcsGitLab = defineIntegration({
    name: "vcs-gitlab",
    fields: {
        baseUrl: { kind: "destination", env: () => undefined, schema: HttpUrlSchema },
        project: { kind: "plain", env: () => undefined },
        token: { kind: "secret", env: () => undefined },
        branch: { kind: "plain", env: () => undefined },
    },
    testSchema: TestResultSchema,
    check: () => true,
    canTest: ({ baseUrl, project, token }) => !!baseUrl && !!project && !!token,
    test: async ({ baseUrl, project, token, branch }) => {
        const projectPath = `/projects/${encodeURIComponent(project!)}`;
        try {
            const res = await gitLabGet(baseUrl!, projectPath, token!);
            if (!res.ok) {
                return { ok: false, error: `gitlab answered ${res.status} for ${project}` };
            }

            if (branch) {
                const found = await gitLabGet(baseUrl!, `${projectPath}/repository/branches/${encodeURIComponent(branch)}`, token!);
                if (!found.ok) {
                    return { ok: false, error: `gitlab answered ${found.status} for branch ${branch}` };
                }
            }
            return { ok: true };
        } catch {
            return { ok: false, error: "gitlab could not be reached" };
        }
    },
});

const PROVIDER_KEY = "vcs.provider";

export async function getVCSProviderName(): Promise<VCSProviderName | undefined> {
    return getSetting<VCSProviderName>(PROVIDER_KEY, env.VCS_PROVIDER === "github" ? "github" : undefined);
}

export async function saveVCSProviderName(provider: VCSProviderName) {
    await saveSetting(PROVIDER_KEY, provider);
}

// The provider in use, or null until one is picked and its settings are complete.
export async function getVCSProvider(): Promise<VCSProvider | null> {
    const provider = await getVCSProviderName();

    if (provider === "github") {
        const { owner, repo, token, branch } = await getConfig(vcsGitHub);
        if (!owner || !repo || !token) {
            return null;
        }
        return createVCSProvider({ provider: "github", owner, repo, token, branch });
    }

    if (provider === "gitlab") {
        const { baseUrl, project, token, branch } = await getConfig(vcsGitLab);
        if (!baseUrl || !project || !token) {
            return null;
        }
        return createVCSProvider({ provider: "gitlab", baseUrl, project, token, branch });
    }

    return null;
}
