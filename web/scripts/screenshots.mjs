import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(SCRIPT_DIR, "..");
const REPO_ROOT = path.resolve(WEB_DIR, "..");
const OUT_DIR = path.join(REPO_ROOT, "docs", "screenshots");

const VIEWPORT = { width: 1140, height: 760 };
const OUTPUT_SIZE = { width: 1140, height: 760 };
const THEMES = ["light", "dark"];

function pnpmCommand() {
  return process.platform === "win32" ? "pnpm.cmd" : "pnpm";
}

function resolvePython() {
  const rel = process.platform === "win32" ? path.join("Scripts", "python.exe") : path.join("bin", "python");
  const venvPython = path.join(REPO_ROOT, ".venv", rel);
  if (fsSync.existsSync(venvPython)) return { cmd: venvPython, prefix: [] };
  return { cmd: "uv", prefix: ["run", "python"] };
}

function runSyncChecked(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, {
    stdio: "inherit",
    shell: process.platform === "win32" && cmd.endsWith(".cmd"),
    ...options,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(" ")}`);
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      if (!address || typeof address === "string") {
        srv.close(() => reject(new Error("Could not allocate a free TCP port")));
        return;
      }
      const { port } = address;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForServer(baseUrl, child, serverLogs, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Next.js server exited early (${child.exitCode}):\n${serverLogs.join("")}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/profiles`);
      if (res.ok) {
        const body = await res.json();
        if (Array.isArray(body?.profiles) && body.profiles.includes("demo")) return;
      }
    } catch {
      // Server not listening yet.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Next.js server at ${baseUrl}:\n${serverLogs.join("")}`);
}

async function stopServer(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already exited.
      }
    }
  }
  await new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, 5000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function ensureChromiumInstalled(chromium) {
  let executable = "";
  try {
    executable = chromium.executablePath();
  } catch {
    executable = "";
  }
  if (executable && fsSync.existsSync(executable)) return;
  console.log("Installing Playwright Chromium browser...");
  runSyncChecked(pnpmCommand(), ["exec", "playwright", "install", "chromium"], { cwd: WEB_DIR });
}

async function downscalePng(resizePage, buffer, width, height) {
  const base64In = buffer.toString("base64");
  const base64Out = await resizePage.evaluate(
    async ({ dataUrl, targetWidth, targetHeight }) => {
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("2D canvas context unavailable");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
      return canvas.toDataURL("image/png").split(",")[1];
    },
    { dataUrl: `data:image/png;base64,${base64In}`, targetWidth: width, targetHeight: height }
  );
  return Buffer.from(base64Out, "base64");
}

async function waitForPageSettled(page) {
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}

async function assertCleanPage(page, label, errors) {
  if (errors.length > 0) {
    throw new Error(`${label}: runtime errors detected:\n${errors.join("\n")}`);
  }
  const alerts = await page.locator('[role="alert"]').allInnerTexts();
  const nonEmptyAlerts = alerts.map((text) => text.trim()).filter(Boolean);
  if (nonEmptyAlerts.length > 0) {
    throw new Error(`${label}: unexpected error banner(s): ${nonEmptyAlerts.join(" | ")}`);
  }
}

async function captureStage(page, resizePage, stage, theme, baseUrl) {
  const errors = [];
  const onPageError = (err) => errors.push(`pageerror: ${err.message}`);
  const onConsole = (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  };
  page.on("pageerror", onPageError);
  page.on("console", onConsole);

  try {
    if (stage === "scrape") {
      await page.goto(`${baseUrl}/scrape`, { waitUntil: "networkidle" });
      await page.locator(".status-banner--done").waitFor({ state: "visible", timeout: 15000 });
      await page.locator(".source-runs table tbody tr").first().waitFor({ state: "visible", timeout: 15000 });
      await page.locator(".page-loading").waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
    } else if (stage === "review") {
      await page.goto(`${baseUrl}/jobs`, { waitUntil: "networkidle" });
      await page.locator(".jobs-table tbody tr").first().waitFor({ state: "visible", timeout: 15000 });
      const targetRow = page.locator(".jobs-table tbody tr", { hasText: "Northwind Labs" }).first();
      await targetRow.locator("button.job-link").click();
      const dialog = page.locator('[role="dialog"]');
      await dialog.waitFor({ state: "visible", timeout: 15000 });
      await dialog.locator(".fit-summary-score").waitFor({ state: "visible", timeout: 15000 });
      await dialog.locator(".drawer-resume-meta").first().waitFor({ state: "visible", timeout: 15000 });
      // Blur close button focus ring so the dialog header looks clean.
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
    } else if (stage === "resumes") {
      await page.goto(`${baseUrl}/resume?tag=northwind-ml-engineer`, { waitUntil: "networkidle" });
      await page.locator(".resume-sheet").waitFor({ state: "visible", timeout: 15000 });
      await page.locator(".loading-row").waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
    } else if (stage === "track") {
      await page.goto(`${baseUrl}/applications`, { waitUntil: "networkidle" });
      await page.locator(".kanban-board .job-card").first().waitFor({ state: "visible", timeout: 15000 });
      await page.locator(".page-loading").waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
    } else {
      throw new Error(`Unknown stage: ${stage}`);
    }

    await waitForPageSettled(page);
    await assertCleanPage(page, `${stage}-${theme}`, errors);

    const rawPng = await page.screenshot({ type: "png" });
    const resized = await downscalePng(resizePage, rawPng, OUTPUT_SIZE.width, OUTPUT_SIZE.height);
    const outPath = path.join(OUT_DIR, `${stage}-${theme}.png`);
    await fs.writeFile(outPath, resized);
    console.log(`Saved ${path.relative(REPO_ROOT, outPath)} (${resized.byteLength} bytes)`);
  } finally {
    page.off("pageerror", onPageError);
    page.off("console", onConsole);
  }
}

async function main() {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "jobnest-screenshots-"));
  const dataDir = path.join(tempDir, "data");
  let server = null;
  let browser = null;

  try {
    const py = resolvePython();
    runSyncChecked(py.cmd, [...py.prefix, path.join(REPO_ROOT, "scripts", "seed_demo.py"), tempDir], {
      cwd: REPO_ROOT,
    });

    const buildIdPath = path.join(WEB_DIR, ".next", "BUILD_ID");
    if (!fsSync.existsSync(buildIdPath)) {
      console.log("Building web app before capturing screenshots...");
      runSyncChecked(pnpmCommand(), ["build"], { cwd: WEB_DIR });
    }

    const { chromium } = await import("playwright");
    await ensureChromiumInstalled(chromium);

    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const serverLogs = [];
    server = spawn(pnpmCommand(), ["start", "--port", String(port)], {
      cwd: WEB_DIR,
      env: { ...process.env, JOBNEST_DATA_DIR: dataDir },
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32",
      detached: process.platform !== "win32",
    });
    server.stdout.on("data", (chunk) => serverLogs.push(chunk.toString()));
    server.stderr.on("data", (chunk) => serverLogs.push(chunk.toString()));

    await waitForServer(baseUrl, server, serverLogs);
    await fs.mkdir(OUT_DIR, { recursive: true });

    browser = await chromium.launch({ headless: true });
    const resizeContext = await browser.newContext();
    const resizePage = await resizeContext.newPage();

    const stages = ["scrape", "review", "resumes", "track"];
    for (const theme of THEMES) {
      const context = await browser.newContext({
        viewport: VIEWPORT,
        deviceScaleFactor: 2,
        colorScheme: theme,
        reducedMotion: "reduce",
      });
      await context.addInitScript((chosenTheme) => {
        localStorage.setItem("theme", chosenTheme);
        localStorage.setItem("applications_view", "kanban");
        if (document.documentElement) {
          document.documentElement.setAttribute("data-theme", chosenTheme);
        }
      }, theme);

      const switchRes = await context.request.post(`${baseUrl}/api/profiles/switch`, {
        data: { name: "demo" },
      });
      if (!switchRes.ok()) {
        throw new Error(`Failed to switch profile to demo: HTTP ${switchRes.status()}`);
      }

      const page = await context.newPage();
      await page.route("**/api/jobspy-version", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ installed: null, latest: null, outdated: false }),
        })
      );

      for (const stage of stages) {
        await captureStage(page, resizePage, stage, theme, baseUrl);
      }

      await context.close();
    }

    await resizeContext.close();
  } finally {
    if (browser) await browser.close().catch(() => {});
    await stopServer(server);
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
