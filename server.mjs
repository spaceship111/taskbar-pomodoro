import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { handleIcal } from "./src/ical-http.js";

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, "dist");
const port = Number(process.env.PORT) || 5173;
const url = `http://localhost:${port}/`;
const openWindow = !process.argv.includes("--no-open");
let allowAutoPin = true;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json",
};

await ensureDist();

if (await alreadyRunning()) {
  if (openWindow) openApp(url);
  process.exit(0);
}

const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url || "/", url).pathname;
    if (path === "/api/health") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (path === "/api/ical") {
      await handleIcal(req, res);
      return;
    }
    if (path === "/api/pin") {
      const on = new URL(req.url || "/", url).searchParams.get("on") !== "0";
      const pinned = await setPinned(on);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ pinned, on }));
      return;
    }
    if (path === "/api/frame") {
      const mode = new URL(req.url || "/", url).searchParams.get("mode") === "tiny" ? "tiny" : "full";
      const framed = await setFrame(mode);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ok: framed, mode }));
      return;
    }
    await sendStatic(res, path);
  } catch (error) {
    res.statusCode = 500;
    res.end(error.message);
  }
});

server.listen(port, () => {
  console.log(`Pomodoro running at ${url}`);
  if (openWindow) openApp(url);
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    if (openWindow) openApp(url);
    process.exit(0);
    return;
  }
  throw error;
});

async function alreadyRunning() {
  try {
    const response = await fetch(`${url}api/health`);
    return response.ok;
  } catch {
    return false;
  }
}

async function ensureDist() {
  try {
    await stat(join(dist, "index.html"));
  } catch {
    console.log("Building the app…");
    await run("npm", ["run", "build"]);
  }
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit", shell: true });
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} failed (${code})`));
    });
  });
}

async function sendStatic(res, path) {
  let relative = path === "/" ? "index.html" : path.replace(/^\/+/, "");
  let file = join(dist, relative);
  if (!file.startsWith(dist)) {
    res.statusCode = 403;
    res.end("Forbidden");
    return;
  }
  try {
    const data = await readFile(file);
    res.setHeader("Content-Type", MIME[extname(file)] || "application/octet-stream");
    if (extname(file) === ".html") {
      res.setHeader("Cache-Control", "no-store");
    }
    res.end(data);
  } catch {
    if (extname(relative)) {
      res.statusCode = 404;
      res.end("Not found");
      return;
    }
    const data = await readFile(join(dist, "index.html"));
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(data);
  }
}

function openApp(target) {
  const host = join(root, "host", "bin", "Pomodoro.exe");
  if (existsSync(host)) {
    execFile(host, [target], { detached: true, stdio: "ignore" }).unref();
  } else {
    const browser = findBrowser();
    if (browser) {
      execFile(
        browser,
        [`--app=${target}`, "--window-size=380,640", "--window-position=40,40"],
        { detached: true, stdio: "ignore" },
      ).unref();
    } else {
      execFile("cmd", ["/c", "start", "", target], { detached: true, stdio: "ignore" }).unref();
    }
  }
  setTimeout(() => {
    if (allowAutoPin) setPinned(true);
  }, 700);
  setTimeout(() => {
    if (allowAutoPin) setPinned(true);
  }, 1800);
  setTimeout(() => {
    if (allowAutoPin) setPinned(true);
  }, 3500);
}

function setFrame(mode) {
  return new Promise((resolve) => {
    const child = execFile(
      "powershell",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        join(root, "scripts", "frame.ps1"),
        "-Mode",
        mode === "tiny" ? "tiny" : "full",
      ],
      { windowsHide: true },
    );
    let out = "";
    child.stdout?.on("data", (chunk) => {
      out += chunk;
    });
    child.on("exit", () => resolve(out.trim().startsWith("ok")));
    child.on("error", () => resolve(false));
  });
}

function setPinned(on) {
  allowAutoPin = on;
  return new Promise((resolve) => {
    const child = execFile(
      "powershell",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        join(root, "scripts", "pin-on-top.ps1"),
        "-Mode",
        on ? "pin" : "unpin",
      ],
      { windowsHide: true },
    );
    let out = "";
    child.stdout?.on("data", (chunk) => {
      out += chunk;
    });
    child.on("exit", () => resolve(Number.parseInt(out.trim(), 10) || 0));
    child.on("error", () => resolve(0));
  });
}

function findBrowser() {
  const local = process.env.LOCALAPPDATA || "";
  return [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    join(local, "Microsoft\\Edge\\Application\\msedge.exe"),
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    join(local, "Google\\Chrome\\Application\\chrome.exe"),
  ].find(existsSync);
}
