import { plugin as shadcn } from "@shadcn/lint";
import tsParser from "@typescript-eslint/parser";
import { defineConfig } from "eslint/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.dirname(fileURLToPath(import.meta.url));

// A store or hook is read only from inside the directory that holds its stores/ or hooks/ folder,
// so state sits at the lowest height that covers every reader (see CLAUDE.md, Frontend).
const storeHeight = {
    meta: { type: "problem", schema: [] },
    create(context) {
        // Relative to this file, not the cwd: editors lint with a workspace folder such as src/components as cwd.
        const file = path.relative(repoRoot, context.filename).replaceAll("\\", "/");
        const rel = file.replace(/^src\//, "");
        // A relative path is resolved to the same src-relative form as the alias, so neither spelling escapes the check.
        const target = (source) => {
            if (source.startsWith("@/")) {
                return source.slice(2);
            }
            if (source.startsWith(".")) {
                return path.posix.join(path.posix.dirname(rel), source);
            }
            return null;
        };
        const check = (node, source) => {
            const resolved = target(source);
            const match = resolved && /^components\/((?:.*\/)?)(?:stores|hooks)\//.exec(resolved);
            if (!match) {
                return;
            }
            const owner = "components/" + match[1];
            if (rel.startsWith(owner)) {
                return;
            }
            // Pages mount the screens: they may read app-wide state and the screen they mount.
            if (rel.startsWith("app/") && (owner === "components/" || owner === "components/review/")) {
                return;
            }
            context.report({ node, message: `${source} is read only from inside src/${owner}` });
        };
        return {
            ImportDeclaration(node) {
                check(node, node.source.value);
            },
            ExportNamedDeclaration(node) {
                if (node.source) {
                    check(node, node.source.value);
                }
            },
            ExportAllDeclaration(node) {
                check(node, node.source.value);
            },
            ImportExpression(node) {
                if (node.source.type === "Literal" && typeof node.source.value === "string") {
                    check(node, node.source.value);
                }
            },
        };
    },
};

// A directory under src/server/routes sets its widest access once, with createRouter(permission) in its index;
// a router mounted outside that gate is an exception declared in this rule's options.
const routerGate = {
    meta: {
        type: "problem",
        schema: [{
            type: "object",
            properties: {
                outsideGate: { type: "array", items: { type: "string" } },
                public: { type: "array", items: { type: "string" } },
            },
            additionalProperties: false,
        }],
    },
    create(context) {
        const { outsideGate = [], public: publicRoutes = [] } = context.options[0] ?? {};
        const file = path.relative(repoRoot, context.filename).replaceAll("\\", "/");
        if (!file.startsWith("src/server/routes/")) {
            return {};
        }
        const rel = file.slice("src/server/routes/".length);
        const moduleOf = (relPath) => relPath.replace(/\.ts$/, "").replace(/\/index$/, "");
        const isDirectoryIndex = /^[^/]+\/index\.ts$/.test(rel) || rel === "mcp.ts";

        if (outsideGate.includes(moduleOf(rel))) {
            let authorizeCalls = 0;
            let firstExport = null;
            return {
                CallExpression(node) {
                    if (node.callee.type === "Identifier" && node.callee.name.startsWith("authorize")) {
                        authorizeCalls++;
                    }
                },
                ExportNamedDeclaration(node) {
                    firstExport ??= node;
                },
                "Program:exit"(program) {
                    if (authorizeCalls === 0) {
                        context.report({
                            node: firstExport ?? program,
                            message: `${moduleOf(rel)} is mounted outside the gate, so it checks the caller with an authorize* call itself`,
                        });
                    }
                },
            };
        }

        if (!isDirectoryIndex) {
            return {};
        }

        const isCreateRouter = (node) => node?.type === "CallExpression"
            && node.callee.type === "Identifier" && node.callee.name === "createRouter";
        const isGate = (node) => isCreateRouter(node)
            && node.arguments[0]?.type === "Literal" && typeof node.arguments[0].value === "string";
        // The router a method chain such as createRouter().openapi(...).route(...) starts from.
        const chainRoot = (node) => {
            let current = node;
            while (current.type === "CallExpression" && current.callee.type === "MemberExpression") {
                current = current.callee.object;
            }
            return current;
        };
        const importedModules = new Map();
        const gatedNames = new Set();
        const gates = [];
        const mountsOutside = [];
        const routesOutside = [];

        return {
            ImportDeclaration(node) {
                const source = node.source.value;
                let target = null;
                if (source.startsWith("@/server/routes/")) {
                    target = source.slice("@/server/routes/".length);
                } else if (source.startsWith(".")) {
                    target = path.posix.join(path.posix.dirname(rel), source);
                }
                if (!target) {
                    return;
                }
                for (const specifier of node.specifiers) {
                    importedModules.set(specifier.local.name, moduleOf(target));
                }
            },
            VariableDeclarator(node) {
                if (node.id.type === "Identifier" && node.init && isGate(chainRoot(node.init))) {
                    gatedNames.add(node.id.name);
                }
            },
            CallExpression(node) {
                if (isGate(node)) {
                    gates.push(node);
                    return;
                }
                if (node.callee.type !== "MemberExpression" || node.callee.property.type !== "Identifier") {
                    return;
                }
                const root = chainRoot(node);
                const ungated = (isCreateRouter(root) && !isGate(root)) || root.type === "NewExpression";
                if (!ungated) {
                    return;
                }
                const method = node.callee.property.name;
                if (method === "route") {
                    mountsOutside.push(node.arguments[1]);
                } else if (["openapi", "get", "post", "put", "patch", "delete", "all", "on"].includes(method)) {
                    routesOutside.push(node);
                }
            },
            "Program:exit"(program) {
                if (gates.length !== 1) {
                    context.report({
                        node: gates[1] ?? program,
                        message: `A directory's index sets its widest access with exactly one createRouter(permission); found ${gates.length}`,
                    });
                }
                for (const mounted of mountsOutside) {
                    if (mounted?.type === "Identifier" && gatedNames.has(mounted.name)) {
                        continue;
                    }
                    const module = mounted?.type === "Identifier" ? importedModules.get(mounted.name) : undefined;
                    if (module && (outsideGate.includes(module) || publicRoutes.includes(module))) {
                        continue;
                    }
                    context.report({
                        node: mounted ?? program,
                        message: "This router is mounted outside the directory's gate. That is an exception: mount it inside the gate, or declare its file in local/router-gate's outsideGate (it authorizes itself) or public, with the reason.",
                    });
                }
                for (const route of routesOutside) {
                    context.report({
                        node: route,
                        message: "This route is defined outside the directory's gate. That is an exception: move it inside the gate, or into its own file declared in local/router-gate's outsideGate or public, with the reason.",
                    });
                }
            },
        };
    },
};

// Raw SQL skips the filter scopedDb puts on c.get("db"), so a query that reads a video's rows declares why every caller may see them.
const rawSqlVisibility = {
    meta: { type: "problem", schema: [] },
    create(context) {
        // The models scopedDb filters in src/server/lib/videos/visible-videos.ts.
        const videoTables = /"(Video|VideoRevision|VideoComment|VideoCommentReaction|VideoEvent|VideoProcessingJob|VideoProcessingStep|VCSRevisionLink)"/;
        const isSqlTag = (tag) => tag.type === "MemberExpression" && tag.property.type === "Identifier"
            && (/^\$(queryRaw|executeRaw)$/.test(tag.property.name)
                || (tag.object.type === "Identifier" && tag.object.name === "Prisma" && tag.property.name === "sql"));

        return {
            TaggedTemplateExpression(node) {
                if (!isSqlTag(node.tag)) {
                    return;
                }

                const sql = node.quasi.quasis.map((quasi) => quasi.value.raw).join(" ");
                const table = videoTables.exec(sql);

                if (table) {
                    context.report({
                        node,
                        message: `Raw SQL reads "${table[1]}" without the visibility filter of c.get("db"). Query through the Prisma API, or declare why every caller may see these rows with eslint-disable.`,
                    });
                }
            },
            "MemberExpression[property.name=/^\\$(queryRaw|executeRaw)(Unsafe|Typed)$/]"(node) {
                context.report({ node, message: "SQL kept outside the template hides its tables from this rule; write it as a $queryRaw / $executeRaw template." });
            },
            "CallExpression[callee.object.name='Prisma'][callee.property.name='raw']"(node) {
                context.report({ node, message: "Prisma.raw builds SQL at run time, which hides its tables from this rule; write the SQL in the template." });
            },
        };
    },
};

// The Role table has one owner directory, so every write and every check that keeps the table consistent sits in it;
// a file outside it that queries the table is an exception declared in this rule's options.
const roleTableOwner = {
    meta: {
        type: "problem",
        schema: [{
            type: "object",
            properties: {
                allow: { type: "array", items: { type: "string" } },
            },
            additionalProperties: false,
        }],
    },
    create(context) {
        const owner = "src/server/lib/roles/";
        const { allow = [] } = context.options[0] ?? {};
        const file = path.relative(repoRoot, context.filename).replaceAll("\\", "/");
        if (file.startsWith(owner) || allow.includes(file)) {
            return {};
        }

        // Matched by the query method that follows .role, which a user's role string does not have.
        const queryMethods = /^(find(Many|Unique|First)(OrThrow)?|create(Many(AndReturn)?)?|update(Many(AndReturn)?)?|upsert|delete(Many)?|count|aggregate|groupBy)$/;
        const nameOf = (node) => {
            if (node.property.type === "Identifier" && !node.computed) {
                return node.property.name;
            }
            return node.property.type === "Literal" ? node.property.value : null;
        };

        return {
            MemberExpression(node) {
                if (node.object.type === "MemberExpression" && nameOf(node.object) === "role" && queryMethods.test(nameOf(node))) {
                    context.report({
                        node,
                        message: `The Role table is read and written only by the modules in ${owner}. Call their functions, or declare this file in local/role-table-owner's allow with the reason.`,
                    });
                }
            },
        };
    },
};

const uiAliases = ["@/components/*", "@/ui/*", "@/app/*", "@/web/*"];
const apiAliases = ["@/api", "@/api/*"];
const serverAliases = ["@/server", "@/server/*"];

// no-restricted-imports in a later block replaces the earlier one, so the routes block lists these again.
const serverImportPatterns = [
    { group: uiAliases, message: "the server does not import the UI" },
    { group: apiAliases, message: "the server does not import api" },
];

// no-restricted-syntax is set per block and the later block replaces the earlier, so a block lists every restriction that applies to its files.
const rawSqlRestriction = {
    selector: "MemberExpression[property.name=/^\\$(queryRaw|executeRaw)$/]",
    message: "The server queries through the Prisma query API; a query Prisma cannot express declares why with eslint-disable.",
};

export default defineConfig([
    {
        files: ["src/**/*.{ts,tsx}"],
        languageOptions: {
            parser: tsParser,
            parserOptions: { ecmaFeatures: { jsx: true } },
        },
        plugins: { shadcn, local: { rules: { "store-height": storeHeight, "router-gate": routerGate, "raw-sql-visibility": rawSqlVisibility, "role-table-owner": roleTableOwner } } },
        // Colours, spacing and shapes come from the tokens in src/styles/globals.css and the
        // wrappers in src/components/ui; a finding means a hand-written exception crept back in.
        rules: {
            "local/store-height": "error",
            "local/role-table-owner": "error",
            "shadcn/no-restyle": ["error", {
                allow: ["layout", "typography"],
                // A popover that wraps a Command list has no padding of its own.
                contracts: [
                    { pattern: "^PopoverContent$", allow: ["layout", "p-0"] },
                    // An icon overlaid inside the field needs room on the left.
                    { pattern: "^(Input|SidebarInput)$", allow: ["layout", "typography", "pl-8"] },
                    // The hover card must not exceed the viewport; the utility is declared in globals.css.
                    { pattern: "^HoverCardContent$", allow: ["layout", "max-w-screen-gutter"] },
                    // The side panel's tab list sits flush against its content.
                    { pattern: "^Tabs$", allow: ["layout", "gap-0"] },
                    // The spinner inherits currentColor; the accent is the only colour it takes.
                    { pattern: "^Spinner$", allow: ["layout", "text-primary"] },
                    // The chat sheet's header holds a button row: shorter than stock, with a rule below.
                    { pattern: "^SheetHeader$", allow: ["layout", "border-b", "py-2"] },
                ],
            }],
            "shadcn/no-raw-colors": "error",
            "shadcn/no-arbitrary-values": "error",
            "shadcn/no-inline-styles": "error",
            "shadcn/no-unknown-classes": "error",
            "shadcn/require-static-classes": "error",
        },
    },
    {
        // Layers: lib sits below the UI and never sees the server.
        files: ["src/lib/**/*.{ts,tsx}"],
        rules: {
            "no-restricted-imports": ["error", {
                patterns: [
                    { group: uiAliases, message: "lib does not import the UI" },
                    { group: serverAliases, message: "lib does not import the server" },
                ],
            }],
        },
    },
    {
        // The client is typed by the routers; a type import leaves nothing in the bundle.
        files: ["src/api/**/*.{ts,tsx}"],
        rules: {
            "no-restricted-imports": ["error", {
                patterns: [
                    { group: uiAliases, message: "api does not import the UI" },
                    { group: ["@/lib/*"], message: "api does not import lib" },
                    { group: serverAliases, message: "api reads the server's types only", allowTypeImports: true },
                ],
            }],
        },
    },
    {
        // The UI talks to the server over HTTP through src/api; the Hono bridge is the one mount point.
        files: ["src/components/**/*.{ts,tsx}", "src/app/**/*.{ts,tsx}"],
        ignores: ["src/app/api/**"],
        rules: {
            "no-restricted-imports": ["error", {
                patterns: [
                    { group: serverAliases, message: "the UI does not import the server" },
                ],
            }],
        },
    },
    {
        // The service worker is its own bundle, built apart from the app.
        files: ["src/service-worker/**/*.ts"],
        rules: {
            "no-restricted-imports": ["error", {
                patterns: [
                    { group: uiAliases, message: "the service worker does not import the UI" },
                    { group: serverAliases, message: "the service worker does not import the server" },
                ],
            }],
        },
    },
    {
        files: ["src/server/**/*.{ts,tsx}"],
        rules: {
            "no-restricted-imports": ["error", { patterns: serverImportPatterns }],
        },
    },
    {
        // Raw SQL is written only where the call declares what Prisma cannot express.
        files: ["src/server/**/*.ts"],
        rules: {
            "no-restricted-syntax": ["error", rawSqlRestriction],
            "local/raw-sql-visibility": "error",
        },
    },
    {
        // A route reads through the gate's c.get("db"), which narrows its reads to the caller's visible videos.
        files: ["src/server/routes/**/*.ts"],
        ignores: [
            // No route under auth sits behind a gate.
            "src/server/routes/auth/**",
            // Outside the gate (local/router-gate's outsideGate and public), so no c.get("db") is set there.
            "src/server/routes/videos/\\[id\\]/stream.ts",
            "src/server/routes/admin/bootstrap.ts",
            "src/server/routes/admin/maintenance/status.ts",
            "src/server/routes/videos/upload/tus.ts",
            "src/server/routes/media/local.ts",
            "src/server/routes/media/nextcloud.ts",
        ],
        rules: {
            "no-restricted-imports": ["error", {
                patterns: [
                    ...serverImportPatterns,
                    { group: ["**/lib/db", "**/lib/db/index"], importNames: ["prisma"], message: "a route reads through c.get(\"db\")" },
                ],
            }],
        },
    },
    {
        files: ["src/server/routes/**/*.ts"],
        // Login hands out the credential, so no route under auth can require one.
        ignores: ["src/server/routes/auth/**"],
        rules: {
            "local/router-gate": ["error", {
                outsideGate: [
                    // Credential cannot be a header: EventSource sends the login cookie.
                    "videos/[id]/stream",
                    // The tus server checks the caller in its hooks and answers refusals in the tus protocol.
                    "videos/upload/tus",
                    // Credential cannot be a header: media elements send the login cookie.
                    "media/local",
                    // Credential cannot be a header: media elements send the login cookie.
                    "media/nextcloud",
                ],
                public: [
                    // No account exists yet: creates the first admin.
                    "admin/bootstrap",
                    // No account exists yet: tells setup whether the first admin is still missing.
                    "admin/maintenance/status",
                ],
            }],
        },
    },
    {
        // The wrappers are the one place that may restyle primitives, and the stock shadcn
        // classes use arbitrary values (ring-[3px], p-[3px]) that the theme has no token for.
        files: ["src/components/ui/**/*.tsx"],
        rules: {
            "shadcn/no-restyle": "off",
            "shadcn/no-arbitrary-values": "off",
            "shadcn/require-static-classes": "off",
        },
    },
]);
