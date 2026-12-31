import { test, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import childProcess, { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openBrowser } from "../src/util/browser.js";
import { homeEnv, tmpRepo } from "./helpers.js";

const savedNoBrowser = process.env.GRAFT_NO_BROWSER;

afterEach(() => {
  mock.restoreAll();
  syncBuiltinESMExports();
  if (savedNoBrowser === undefined) delete process.env.GRAFT_NO_BROWSER;
  else process.env.GRAFT_NO_BROWSER = savedNoBrowser;
});

async function freePort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>((resolve, reject) => {
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 4861;
  await new Promise<void>((resolve, reject) => srv.close((err) => (err ? reject(err) : resolve())));
  return port;
}

test("openBrowser absorbs asynchronous ENOENT spawn errors", async () => {
  delete process.env.GRAFT_NO_BROWSER;
  const dir = tmpRepo("browser-opener");
  const realSpawn = childProcess.spawn;
  let closed = Promise.resolve();
  let errorListeners = 0;
  const spawnMock = mock.method(childProcess, "spawn", () => {
    const child = realSpawn(join(dir, "missing-opener"), ["http://127.0.0.1:4400"], { stdio: "ignore" });
    closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
    const origUnref = child.unref.bind(child);
    child.unref = () => {
      errorListeners = child.listenerCount("error");
      return origUnref();
    };
    return child;
  });
  syncBuiltinESMExports();

  try {
    assert.doesNotThrow(() => openBrowser("http://127.0.0.1:4400"));
    await closed;
    assert.equal(spawnMock.mock.callCount(), 1);
    assert.ok(errorListeners >= 1, "expected an error listener on the opener child process");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("openBrowser does not spawn when GRAFT_NO_BROWSER is set", () => {
  process.env.GRAFT_NO_BROWSER = "1";
  const spawnMock = mock.method(childProcess, "spawn", () => {
    throw new Error("spawn should not be called when GRAFT_NO_BROWSER is set");
  });
  syncBuiltinESMExports();

  openBrowser("http://127.0.0.1:4400");
  assert.equal(spawnMock.mock.callCount(), 0);
});

test("viz keeps serving after an asynchronous ENOENT browser opener error", async () => {
  const root = tmpRepo("viz-missing-opener");
  const home = tmpRepo("viz-missing-opener-home");
  const contextDir = join(root, ".context");
  mkdirSync(contextDir, { recursive: true });
  writeFileSync(
    join(contextDir, "alpha.md"),
    "---\nname: Alpha\nslug: alpha\ntype: system\nsources: []\nlinks: []\n---\nbody\n",
  );
  const port = await freePort();
  const cliUrl = pathToFileURL(join(process.cwd(), "src", "cli.ts")).href;
  const missingOpener = join(root, "missing-opener");
  const script = `
    import childProcess from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    const realSpawn = childProcess.spawn;
    const missingOpener = ${JSON.stringify(missingOpener)};
    childProcess.spawn = (cmd, args, opts) => {
      if (cmd === "open" || cmd === "start" || cmd === "xdg-open") {
        const child = realSpawn(missingOpener, args ?? [], { stdio: "ignore" });
        child.once("close", () => process.stdout.write("OPENER_CLOSED\\n"));
        return child;
      }
      return realSpawn(cmd, args, opts);
    };
    syncBuiltinESMExports();
    process.argv = [process.execPath, ${JSON.stringify(cliUrl)}, "viz", ${JSON.stringify(root)}, "--dir", ${JSON.stringify(contextDir)}, "--port", ${JSON.stringify(String(port))}];
    await import(${JSON.stringify(cliUrl)});
  `;

  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
    cwd: process.cwd(),
    env: {
      ...homeEnv(home),
      DO_NOT_TRACK: "1",
      GRAFT_NO_TRAIL_SWITCH: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stdout = "";
  let stderr = "";
  let url: string | undefined;
  let openerClosed = false;
  let settled = false;
  const ready = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`timed out waiting for viz URL and opener close\nstdout: ${stdout}\nstderr: ${stderr}`));
      }
    }, 15_000);
    const maybeDone = () => {
      if (!settled && url && openerClosed) {
        settled = true;
        clearTimeout(timer);
        resolve(url);
      }
    };
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      const m = stdout.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (m) url = m[0];
      if (stdout.includes("OPENER_CLOSED")) openerClosed = true;
      maybeDone();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.once("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    child.once("exit", (code, signal) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`viz exited early (code=${code}, signal=${signal})\nstdout: ${stdout}\nstderr: ${stderr}`));
      }
    });
  });

  try {
    const vizUrl = await ready;
    assert.equal(child.exitCode, null, `viz process exited unexpectedly:\nstdout: ${stdout}\nstderr: ${stderr}`);
    const graphRes = await fetch(`${vizUrl}/api/context-graph`);
    assert.equal(graphRes.status, 200);
    const graph = (await graphRes.json()) as { meta: { nodeCount: number } };
    assert.equal(graph.meta.nodeCount, 1);
  } finally {
    if (child.exitCode === null) {
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      child.kill();
      await exited;
    }
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
