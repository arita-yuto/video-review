import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubProvider } from "@/server/lib/vcs/providers/github";
import { GitLabProvider } from "@/server/lib/vcs/providers/gitlab";
import type { VCSProvider } from "@/server/lib/vcs/provider";
import type { ChangeSet } from "@/server/lib/vcs/types";

type ScenarioMerge = {
    id: number;
    title: string;
    author: string;
    mergedAt: string | null;
    closedAt?: string;
    targetBranch: string;
    labels: string[];
    files: string[];
};

type ScenarioCommit = {
    hash: string;
    title: string;
    author: string;
    authorEmail: string;
    date: string;
    branch: string;
    files: string[];
};

const from = new Date("2026-03-10T00:00:00.000Z");
const to = new Date("2026-03-20T00:00:00.000Z");

const commitHashes = {
    inRange: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    beforeRange: "b2c3d4e5f60718293a4b5c6d7e8f901234567890",
    bot: "c3d4e5f60718293a4b5c6d7e8f9012345678901a",
};

const scenario: { merges: ScenarioMerge[]; commits: ScenarioCommit[] } = {
    merges: [
        {
            id: 101,
            title: "Player moves with acceleration",
            author: "alice",
            mergedAt: "2026-03-15T10:00:00.000Z",
            targetBranch: "main",
            labels: ["gameplay"],
            files: ["Assets/Player/Move.cs", "Assets/Scenes/Main.unity"],
        },
        {
            id: 102,
            title: "Merged before the range",
            author: "alice",
            mergedAt: "2026-03-05T10:00:00.000Z",
            targetBranch: "main",
            labels: [],
            files: ["Assets/Old.cs"],
        },
        {
            id: 103,
            title: "Merged after the range",
            author: "alice",
            mergedAt: "2026-03-25T10:00:00.000Z",
            targetBranch: "main",
            labels: [],
            files: ["Assets/Late.cs"],
        },
        {
            id: 104,
            title: "Closed without merging",
            author: "alice",
            mergedAt: null,
            closedAt: "2026-03-14T10:00:00.000Z",
            targetBranch: "main",
            labels: [],
            files: ["Assets/Abandoned.cs"],
        },
        {
            id: 105,
            title: "Update dependency",
            author: "bot",
            mergedAt: "2026-03-16T10:00:00.000Z",
            targetBranch: "main",
            labels: ["dependencies"],
            files: ["package.json"],
        },
        {
            id: 106,
            title: "Hotfix on the release branch",
            author: "alice",
            mergedAt: "2026-03-17T10:00:00.000Z",
            targetBranch: "release",
            labels: [],
            files: ["Assets/Hotfix.cs"],
        },
    ],
    commits: [
        {
            hash: commitHashes.inRange,
            title: "Tune player acceleration",
            author: "alice",
            authorEmail: "alice@example.com",
            date: "2026-03-15T12:00:00.000Z",
            branch: "main",
            files: ["Assets/Player/Move.cs"],
        },
        {
            hash: commitHashes.beforeRange,
            title: "Committed before the range",
            author: "alice",
            authorEmail: "alice@example.com",
            date: "2026-03-05T12:00:00.000Z",
            branch: "main",
            files: ["Assets/Old.cs"],
        },
        {
            hash: commitHashes.bot,
            title: "Update dependency",
            author: "bot",
            authorEmail: "",
            date: "2026-03-16T12:00:00.000Z",
            branch: "main",
            files: ["package.json"],
        },
    ],
};

const expected = {
    merge: {
        id: "101",
        title: "Player moves with acceleration",
        description: null,
        author: "alice",
        mergedAt: "2026-03-15T10:00:00.000Z",
        labels: ["gameplay"],
        relevance: "high",
        relevanceReason: "pending",
    },
    commit: {
        hash: commitHashes.inRange,
        shortHash: commitHashes.inRange.slice(0, 7),
        message: "Tune player acceleration",
        author: "alice",
        committedAt: "2026-03-15T12:00:00.000Z",
        relevance: "high",
        relevanceReason: "pending",
    },
    mergeFiles: ["Assets/Player/Move.cs", "Assets/Scenes/Main.unity"],
    commitFiles: ["Assets/Player/Move.cs"],
};

function jsonResponse(data: unknown) {
    return { ok: true, status: 200, statusText: "OK", json: async () => data };
}

function notFound() {
    return { ok: false, status: 404, statusText: "Not Found", json: async () => ({ message: "404 Not Found" }) };
}

function paginate<T>(items: T[], params: URLSearchParams): T[] {
    const perPage = Number(params.get("per_page") ?? 30);
    const page = Number(params.get("page") ?? 1);
    return items.slice((page - 1) * perPage, page * perPage);
}

function githubDate(iso: string): string {
    return iso.replace(".000Z", "Z");
}

function githubServer(world: typeof scenario) {
    const prefix = "/repos/org/game";

    const pulls = world.merges.map(m => {
        const closedAt = m.mergedAt ?? m.closedAt!;
        return {
            number: m.id,
            state: "closed",
            title: m.title,
            body: null,
            user: { login: m.author === "bot" ? "renovate[bot]" : m.author },
            merged_at: m.mergedAt ? githubDate(m.mergedAt) : null,
            updated_at: githubDate(closedAt),
            html_url: `https://github.com/org/game/pull/${m.id}`,
            base: { ref: m.targetBranch },
            labels: m.labels.map(name => ({ name })),
        };
    });

    const commits = world.commits.map(c => ({
        sha: c.hash,
        commit: {
            message: `${c.title}\n\nDetails of the change.`,
            author: {
                name: c.author === "bot" ? "renovate[bot]" : c.author,
                email: c.author === "bot" ? "29139614+renovate[bot]@users.noreply.github.com" : c.authorEmail,
                date: githubDate(c.date),
            },
        },
        html_url: `https://github.com/org/game/commit/${c.hash}`,
    }));

    return async (input: string) => {
        const url = new URL(input);
        const params = url.searchParams;

        if (url.host !== "api.github.com" || !url.pathname.startsWith(prefix)) {
            return notFound();
        }

        const path = url.pathname.slice(prefix.length);

        if (path === "/pulls") {
            let list = pulls;
            const state = params.get("state") ?? "open";

            if (state !== "all") {
                list = list.filter(p => p.state === state);
            }

            const base = params.get("base");

            if (base) {
                list = list.filter(p => p.base.ref === base);
            }

            if (params.get("sort") === "updated") {
                list = [...list].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
            }

            return jsonResponse(paginate(list, params));
        }

        const pullFiles = path.match(/^\/pulls\/(\d+)\/files$/);

        if (pullFiles) {
            const merge = world.merges.find(m => m.id === Number(pullFiles[1]));
            return merge ? jsonResponse(paginate(merge.files.map(filename => ({ filename })), params)) : notFound();
        }

        if (path === "/commits") {
            let list = commits;
            const sha = params.get("sha");
            const since = params.get("since");
            const until = params.get("until");

            if (sha) {
                list = list.filter(c => world.commits.find(s => s.hash === c.sha)!.branch === sha);
            }

            if (since) {
                list = list.filter(c => new Date(c.commit.author.date) >= new Date(since));
            }

            if (until) {
                list = list.filter(c => new Date(c.commit.author.date) <= new Date(until));
            }

            list = [...list].sort((a, b) => b.commit.author.date.localeCompare(a.commit.author.date));
            return jsonResponse(paginate(list, params));
        }

        const commitDetail = path.match(/^\/commits\/([0-9a-f]{40})$/);

        if (commitDetail) {
            const commit = world.commits.find(c => c.hash === commitDetail[1]);
            return commit ? jsonResponse({ sha: commit.hash, files: commit.files.map(filename => ({ filename })) }) : notFound();
        }

        return notFound();
    };
}

function gitlabServer(world: typeof scenario) {
    const prefix = "/api/v4/projects/group%2Fgame";

    const mergeRequests = world.merges.map(m => ({
        iid: m.id,
        state: m.mergedAt ? "merged" : "closed",
        title: m.title,
        description: "",
        author: { username: m.author === "bot" ? "project_7_bot_3f2a1c" : m.author },
        merged_at: m.mergedAt,
        closed_at: m.mergedAt ? null : m.closedAt,
        target_branch: m.targetBranch,
        web_url: `https://gitlab.example.com/group/game/-/merge_requests/${m.id}`,
        labels: m.labels,
    }));

    const commits = world.commits.map(c => ({
        id: c.hash,
        short_id: c.hash.slice(0, 8),
        title: c.title,
        message: `${c.title}\n\nDetails of the change.`,
        author_name: c.author === "bot" ? "renovate" : c.author,
        author_email: c.author === "bot" ? "project_7_bot_3f2a1c@noreply.gitlab.example.com" : c.authorEmail,
        committed_date: c.date,
        web_url: `https://gitlab.example.com/group/game/-/commit/${c.hash}`,
    }));

    return async (input: string) => {
        const url = new URL(input);
        const params = url.searchParams;

        if (url.host !== "gitlab.example.com" || !url.pathname.startsWith(prefix)) {
            return notFound();
        }

        const path = url.pathname.slice(prefix.length);

        if (path === "/merge_requests") {
            let list = mergeRequests;
            const state = params.get("state");
            const targetBranch = params.get("target_branch");
            const mergedAfter = params.get("merged_after");
            const mergedBefore = params.get("merged_before");

            if (state && state !== "all") {
                list = list.filter(mr => mr.state === state);
            }

            if (targetBranch) {
                list = list.filter(mr => mr.target_branch === targetBranch);
            }

            if (mergedAfter) {
                list = list.filter(mr => mr.merged_at !== null && new Date(mr.merged_at) >= new Date(mergedAfter));
            }

            if (mergedBefore) {
                list = list.filter(mr => mr.merged_at !== null && new Date(mr.merged_at) <= new Date(mergedBefore));
            }

            return jsonResponse(paginate(list, params));
        }

        const mergeDiffs = path.match(/^\/merge_requests\/(\d+)\/diffs$/);

        if (mergeDiffs) {
            const merge = world.merges.find(m => m.id === Number(mergeDiffs[1]));
            return merge ? jsonResponse(paginate(merge.files.map(new_path => ({ new_path })), params)) : notFound();
        }

        if (path === "/repository/commits") {
            let list = commits;
            const refName = params.get("ref_name");
            const since = params.get("since");
            const until = params.get("until");

            if (refName) {
                list = list.filter(c => world.commits.find(s => s.hash === c.id)!.branch === refName);
            }

            if (since) {
                list = list.filter(c => new Date(c.committed_date) >= new Date(since));
            }

            if (until) {
                list = list.filter(c => new Date(c.committed_date) <= new Date(until));
            }

            list = [...list].sort((a, b) => b.committed_date.localeCompare(a.committed_date));
            return jsonResponse(paginate(list, params));
        }

        const commitDiff = path.match(/^\/repository\/commits\/([0-9a-f]{40})\/diff$/);

        if (commitDiff) {
            const commit = world.commits.find(c => c.hash === commitDiff[1]);
            return commit ? jsonResponse(paginate(commit.files.map(new_path => ({ new_path })), params)) : notFound();
        }

        return notFound();
    };
}

function normalize(changes: ChangeSet) {
    const merges = changes.pullRequests
        .map(({ url: _url, mergedAt, ...rest }) => ({ ...rest, mergedAt: mergedAt.toISOString() }))
        .sort((a, b) => a.id.localeCompare(b.id));

    const commits = changes.commits
        .map(({ url: _url, committedAt, ...rest }) => ({ ...rest, committedAt: committedAt.toISOString() }))
        .sort((a, b) => a.hash.localeCompare(b.hash));

    return { merges, commits };
}

const providers: { name: string; provider: VCSProvider; server: (input: string) => Promise<unknown> }[] = [
    {
        name: "github",
        provider: new GitHubProvider({ owner: "org", repo: "game", token: "test-token", branch: "main" }),
        server: githubServer(scenario),
    },
    {
        name: "gitlab",
        provider: new GitLabProvider({ baseUrl: "https://gitlab.example.com", project: "group/game", token: "test-token", branch: "main" }),
        server: gitlabServer(scenario),
    },
];

describe.each(providers)("$name provider", ({ provider, server }) => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    async function changes() {
        vi.stubGlobal("fetch", vi.fn(server));
        return normalize(await provider.getChanges({ from, to }));
    }

    it("lists the merges into the branch within the range", async () => {
        const { merges } = await changes();

        expect(merges).toContainEqual(expected.merge);
        expect(merges.map(m => m.id)).not.toContain("102");
        expect(merges.map(m => m.id)).not.toContain("103");
        expect(merges.map(m => m.id)).not.toContain("104");
    });

    it("leaves out merges into another branch", async () => {
        const { merges } = await changes();

        expect(merges.map(m => m.id)).not.toContain("106");
    });

    it("leaves out merges authored by a bot", async () => {
        const { merges } = await changes();

        expect(merges.map(m => m.id)).not.toContain("105");
    });

    it("lists the commits on the branch within the range", async () => {
        const { commits } = await changes();

        expect(commits).toContainEqual(expected.commit);
        expect(commits.map(c => c.hash)).not.toContain(commitHashes.beforeRange);
    });

    it("leaves out commits authored by a bot", async () => {
        const { commits } = await changes();

        expect(commits.map(c => c.hash)).not.toContain(commitHashes.bot);
    });

    it("returns the changed files of a merge and of a commit", async () => {
        vi.stubGlobal("fetch", vi.fn(server));

        expect(await provider.fetchMergeFiles!("101")).toEqual(expected.mergeFiles);
        expect(await provider.fetchCommitFiles!(commitHashes.inRange)).toEqual(expected.commitFiles);
    });
});
