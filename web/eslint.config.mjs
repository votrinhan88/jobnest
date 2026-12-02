import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const boundary = (patterns) => ({
  rules: { "no-restricted-imports": ["error", { patterns }] },
});

const sharedBoundary = boundary([
  { group: ["@/server", "@/server/*"], message: "Shared code must not import server code." },
  { group: ["@/features/*"], message: "Shared code must not import a feature." },
]);

const featureBoundary = (own) =>
  boundary([
    { group: ["@/server", "@/server/*"], message: "Features reach server code through app routes, not directly." },
    { group: ["@/features/*", `!@/features/${own}`, `!@/features/${own}/*`], message: "A feature must not import another feature." },
  ]);

const FEATURES = ["jobs", "applications", "archived", "statistics", "scrape", "profile", "resumes"];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { files: ["shared/**/*.{ts,tsx}"], ...sharedBoundary },
  {
    files: ["server/**/*.ts"],
    ...boundary([{ group: ["@/features", "@/features/*", "@/app", "@/app/*"] }]),
  },
  {
    files: ["mcp/**/*.ts"],
    ...boundary([
      {
        group: [
          "@/features",
          "@/features/*",
          "@/app",
          "@/app/*",
          "@/server/profile",
          "next",
          "next/*",
        ],
      },
    ]),
  },
  ...FEATURES.map((name) => ({ files: [`features/${name}/**/*.{ts,tsx}`], ...featureBoundary(name) })),
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "dist/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
