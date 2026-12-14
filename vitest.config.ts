import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
    test: {
        environment: "node",
        include: ["tests/**/*.test.ts"],
        reporters: ["default", "junit"],
        outputFile: { junit: "tests/test-results/junit.xml" },
    },
    resolve: {
        alias: {
            "@/ui": path.resolve(__dirname, "src/components/ui"),
            "@": path.resolve(__dirname, "src"),
            "@tests": path.resolve(__dirname, "tests"),
            "server-only": path.resolve(__dirname, "tests/mocks/server-only.ts"),
        },
    },
});
