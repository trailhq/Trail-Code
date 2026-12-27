/**
 * #976: `graft build --deep --no-concepts` skips the concept pass and runs
 * only the per-symbol summary pass, refuses on a workspace parent, and is a
 * no-op without `--deep`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readGraph, wiringPath } from "../src/graph/write.js";
import { tmpRepo } from "./helpers.js";

interface StubStats {
  totalCalls: number;
  conceptCalls: number;
  symbolCalls: number;
}

async function stubProviderServer(): Promise<{
  url: string;
  stats: () => StubStats;
  close: () => Promise<void>;
}> {
  const stats: StubStats = { totalCalls: 0, conceptCalls: 0, symbolCalls: 0 };
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      tools?: Array<{ function?: { name?: string } }>;
      messages?: Array<{ role?: string; content?: string }>;
    };
    stats.totalCalls++;
    const isSymbolCall = (body.tools ?? []).some((t) => t.function?.name === "record_symbols");

    if (isSymbolCall) {
      stats.symbolCalls++;
      const userText = body.messages?.find((m) => m.role === "user")?.content ?? "";
      const ids = [...userText.matchAll(/\| id=([^\r\n]+)/g)].map((m) => m[1]!.trim());
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "stub-sym",
          object: "chat.completion",
          choices: [
            {
              index: 0,
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: {
                      name: "record_symbols",
                      arguments: JSON.stringify({
                        symbols: ids.map((id) => ({
                          id,
                          summary: `Stub summary for ${id}.`,
                          crux_start: 0,
                          crux_end: 0,
                        })),
                      }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        }),
      );
      return;
    }

    stats.conceptCalls++;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: "stub-concept",
        object: "chat.completion",
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content: "No concepts." },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    );
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (addr === null || typeof addr === "string") throw new Error("no port");
  return {
    url: `http://127.0.0.1:${addr.port}/v1`,
    stats: () => ({ ...stats }),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function makeRepo(tag: string): string {
  const dir = tmpRepo(tag);
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(
    join(dir, "src", "calc.ts"),
    "export function add(a: number, b: number): number {\n  return a + b;\n}\n",
  );
  return dir;
}

function makeWorkspaceParent(): string {
  const parent = mkdtempSync(join(tmpdir(), "no-concepts-ws-"));
  for (const child of ["repoA", "repoB"]) {
    mkdirSync(join(parent, child, ".git"), { recursive: true });
    writeFileSync(join(parent, child, "main.ts"), "export const x = 1;\n");
  }
  return parent;
}

async function runBuild(
  dir: string,
  baseUrl: string,
  extra: string[],
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const child = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      "src/cli.ts",
      "--provider",
      "openai",
      "--api-key",
      "test-key",
      "--base-url",
      baseUrl,
      "--model",
      "test-model",
      "build",
      dir,
      ...extra,
    ],
    { env: { ...process.env, GRAFT_LLM_RETRIES: "0", DO_NOT_TRACK: "1" } },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (c: string) => (stdout += c));
  child.stderr.setEncoding("utf8").on("data", (c: string) => (stderr += c));
  const status = await new Promise<number | null>((resolve) => child.on("close", resolve));
  return { status, stdout, stderr };
}

test("#976: --deep --no-concepts skips the concept pass and summarizes symbols", async () => {
  const stub = await stubProviderServer();
  try {
    const dir = makeRepo("no-concepts-deep");
    const r = await runBuild(dir, stub.url, ["--deep", "--no-concepts", "-j", "1"]);
    assert.equal(r.status, 0, `expected exit 0\n${r.stderr}\n${r.stdout}`);
    assert.match(r.stdout, /concepts: skipped \(--no-concepts\)/);
    assert.match(r.stdout, /meaning: [1-9]\d* computed/);

    const s = stub.stats();
    assert.equal(s.conceptCalls, 0, `expected 0 concept-pass requests, got ${JSON.stringify(s)}`);
    assert.ok(s.symbolCalls > 0, `expected at least 1 symbol-pass request, got ${JSON.stringify(s)}`);

    const graph = readGraph(wiringPath(join(dir, "graft")));
    assert.ok(graph, "expected built wiring graph");
    const addNode = graph.nodes.find((n) => n.id === "src/calc.ts#add");
    assert.ok(addNode, "expected src/calc.ts#add node in wiring graph");
    assert.equal(addNode.summary_state, "ready");
    assert.equal(addNode.summary, "Stub summary for src/calc.ts#add.");
  } finally {
    await stub.close();
  }
});

test("#976: --no-concepts does nothing without --deep", async () => {
  const stub = await stubProviderServer();
  try {
    const dir = makeRepo("no-concepts-fast");
    const r = await runBuild(dir, stub.url, ["--no-concepts"]);
    assert.equal(r.status, 0, `expected exit 0\n${r.stderr}\n${r.stdout}`);
    assert.doesNotMatch(r.stdout, /concepts: skipped/);
    assert.equal(stub.stats().totalCalls, 0);
  } finally {
    await stub.close();
  }
});

test("#976: --deep --no-concepts refuses on a workspace parent", async () => {
  const stub = await stubProviderServer();
  const parent = makeWorkspaceParent();
  try {
    const r = await runBuild(parent, stub.url, ["--deep", "--no-concepts"]);
    assert.equal(r.status, 1, `expected exit 1\n${r.stderr}\n${r.stdout}`);
    assert.match(r.stderr, /--no-concepts is not supported on a workspace parent/);
    assert.equal(stub.stats().totalCalls, 0);
  } finally {
    rmSync(parent, { recursive: true, force: true });
    await stub.close();
  }
});
