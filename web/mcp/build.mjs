import path from "path";
import { fileURLToPath } from "url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, "..");

const serverOnlyPlugin = {
  name: "server-only-empty",
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /^server-only$/ }, () => ({
      path: "server-only",
      namespace: "server-only-empty",
    }));
    pluginBuild.onLoad({ filter: /.*/, namespace: "server-only-empty" }, () => ({
      contents: "",
      loader: "js",
    }));
  },
};

await build({
  entryPoints: [path.join(webDir, "mcp", "cli.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  tsconfig: path.join(webDir, "tsconfig.json"),
  outfile: path.join(webDir, "dist", "jobnest-mcp.mjs"),
  banner: { js: "#!/usr/bin/env node" },
  external: ["pdfjs-dist/legacy/build/pdf.mjs"],
  plugins: [serverOnlyPlugin],
});
