import type { VCSProvider, GetChangesParams } from "@/server/lib/vcs/provider";
import type { ChangeSet, PullRequest, Commit } from "@/server/lib/vcs/types";
import { ServerError } from "@/server/lib/server-error";

type GitLabConfig = {
    baseUrl: string;
    project: string;
    token: string;
    branch?: string;
};

type GitLabMR = {
    iid: number;
    title: string;
    description: string | null;
    author: { username: string } | null;
    merged_at: string | null;
    web_url: string;
    labels: string[];
};

type GitLabCommit = {
    id: string;
    title: string;
    author_name: string;
    author_email: string;
    committed_date: string;
    web_url: string;
};

type GitLabDiff = {
    new_path: string;
};

// Project and group access tokens act as bot users named project_<id>_bot_<suffix>, also the local part of their commit email.
const BOT_ACCOUNT = /^(project|group)_\d+_bot/;

export class GitLabProvider implements VCSProvider {
    readonly name: string;
    private readonly config: GitLabConfig;

    constructor(config: GitLabConfig) {
        this.config = config;
        this.name = `gitlab:${config.project}`;
    }

    async getChanges(params: GetChangesParams): Promise<ChangeSet> {
        const branch = params.branch ?? this.config.branch ?? "main";
        const [pullRequests, commits] = await Promise.all([
            this.fetchMergeRequests(params.from, params.to, branch),
            this.fetchCommits(params.from, params.to, branch),
        ]);
        return {
            pullRequests,
            commits,
            range: { from: params.from ?? null, to: params.to },
        };
    }

    async fetchMergeFiles(mergeId: string): Promise<string[]> {
        const files: string[] = [];
        let page = 1;
        const perPage = 100;

        while (true) {
            const path = `/merge_requests/${mergeId}/diffs?per_page=${perPage}&page=${page}`;
            const { data: diffs, hasNext } = await this.get<GitLabDiff[]>(path);
            files.push(...diffs.map(d => d.new_path));

            if (!hasNext) {
                break;
            }
            page++;
        }

        return files;
    }

    async fetchCommitFiles(hash: string): Promise<string[]> {
        const files: string[] = [];
        let page = 1;
        const perPage = 100;

        while (true) {
            const path = `/repository/commits/${hash}/diff?per_page=${perPage}&page=${page}`;
            const { data: diffs, hasNext } = await this.get<GitLabDiff[]>(path);
            files.push(...diffs.map(d => d.new_path));

            if (!hasNext) {
                break;
            }
            page++;
        }

        return files;
    }

    private async fetchMergeRequests(from: Date | undefined, to: Date, branch: string): Promise<PullRequest[]> {
        const results: PullRequest[] = [];
        let page = 1;
        const perPage = 100;

        const fromParam = from ? `&merged_after=${from.toISOString()}` : "";

        while (true) {
            const path =
                `/merge_requests?state=merged&target_branch=${encodeURIComponent(branch)}${fromParam}` +
                `&merged_before=${to.toISOString()}&per_page=${perPage}&page=${page}`;

            const { data: mergeRequests, hasNext } = await this.get<GitLabMR[]>(path);

            for (const mr of mergeRequests) {
                if (!mr.merged_at) {
                    continue;
                }

                if (mr.author && BOT_ACCOUNT.test(mr.author.username)) {
                    continue;
                }

                results.push({
                    id: String(mr.iid),
                    title: mr.title,
                    description: mr.description || null,
                    author: mr.author?.username ?? "unknown",
                    mergedAt: new Date(mr.merged_at),
                    url: mr.web_url,
                    labels: mr.labels,
                    // Relevance is applied by the route after vcsWatchPaths are resolved
                    relevance: "high",
                    relevanceReason: "pending",
                });
            }

            if (!hasNext) {
                break;
            }
            page++;
        }

        return results;
    }

    private async fetchCommits(from: Date | undefined, to: Date, branch: string): Promise<Commit[]> {
        const results: Commit[] = [];
        let page = 1;
        const perPage = 100;

        const sinceParam = from ? `&since=${from.toISOString()}` : "";
        const untilParam = `&until=${to.toISOString()}`;

        while (true) {
            const path =
                `/repository/commits?ref_name=${encodeURIComponent(branch)}${sinceParam}${untilParam}` +
                `&per_page=${perPage}&page=${page}`;

            const { data: commitPage, hasNext } = await this.get<GitLabCommit[]>(path);

            for (const c of commitPage) {
                if (BOT_ACCOUNT.test(c.author_email)) {
                    continue;
                }

                results.push({
                    hash: c.id,
                    shortHash: c.id.slice(0, 7),
                    message: c.title,
                    author: c.author_name,
                    committedAt: new Date(c.committed_date),
                    url: c.web_url,
                    relevance: "high",
                    relevanceReason: "pending",
                });
            }

            if (!hasNext) {
                break;
            }
            page++;
        }

        return results;
    }

    private async get<T>(path: string): Promise<{ data: T; hasNext: boolean }> {
        const url = `${this.config.baseUrl}/api/v4/projects/${encodeURIComponent(this.config.project)}${path}`;
        const res = await fetch(url, { headers: { "PRIVATE-TOKEN": this.config.token } });
        if (!res.ok) {
            // GitLab explains the failure in the body's message or error, e.g. "404 Project Not Found".
            const body = await res.json().catch(() => null) as { message?: string; error?: string } | null;
            const reason = body?.message ?? body?.error ?? res.statusText;
            throw new ServerError(`GitLab API error: ${res.status} ${reason} — ${url}`, 502);
        }
        const data = await res.json() as T;
        return { data, hasNext: res.headers.get("link")?.includes('rel="next"') ?? false };
    }
}
