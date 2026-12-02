import path from "path";
import { fileURLToPath } from "url";
import { JobNestMcpServer, runStdio } from "./server";

export interface CliArgs {
  profile?: string;
  dataDir?: string;
}

export function parseCliArgs(argv: string[]): CliArgs {
  const parsed: CliArgs = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--profile" && i + 1 < argv.length) {
      parsed.profile = argv[++i];
    } else if (arg.startsWith("--profile=")) {
      parsed.profile = arg.slice("--profile=".length);
    } else if (arg === "--data-dir" && i + 1 < argv.length) {
      parsed.dataDir = argv[++i];
    } else if (arg.startsWith("--data-dir=")) {
      parsed.dataDir = arg.slice("--data-dir=".length);
    }
  }
  return parsed;
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const parsed = parseCliArgs(argv);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  process.env.JOBNEST_REPO_ROOT = root;
  if (parsed.dataDir) {
    process.env.JOBNEST_DATA_DIR = path.resolve(parsed.dataDir);
  } else if (!process.env.JOBNEST_DATA_DIR) {
    process.env.JOBNEST_DATA_DIR = path.join(root, "data");
  }

  await runStdio(
    process.stdin,
    process.stdout,
    new JobNestMcpServer({ defaultProfile: parsed.profile })
  );
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  void main();
}
