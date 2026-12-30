/**
 * Network-free tests for the Hopscotch provider. The Hopscotch gateway is
 * OpenAI-compatible, so the adapter reuses the OpenAI translation (verified in
 * llm-adapters.test.ts); here we assert the Hopscotch-specific behavior: the
 * `hopscotch:` label, factory wiring, the default base URL, config/env
 * resolution, and `/v1/models` auto-discovery. Stub clients mean no key and
 * no network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type OpenAI from "openai";
import {
  HopscotchChatModel,
  listHopscotchModels,
  DEFAULT_HOPSCOTCH_BASE_URL,
} from "../src/ai/llm/hopscotch.js";
import { createChatModel } from "../src/ai/llm/factory.js";
import { resolveConfig } from "../src/ai/providers.js";

function fakeOpenAI(resp: unknown) {
  const box: { params?: any } = {};
  const client = {
    chat: { completions: { create: async (params: any) => ((box.params = params), resp) } },
  } as unknown as OpenAI;
  return { client, box };
}

function openAiResp(over: Partial<any> = {}): any {
  return {
    choices: [{ message: { content: "ok", tool_calls: [] }, finish_reason: "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
    ...over,
  };
}

const CONFIG_ENV = [
  "GRAFT_PROVIDER",
  "GRAFT_API_KEY",
  "OPENROUTER_API_KEY",
  "ORCAROUTER_API_KEY",
  "HOPSCOTCH_API_KEY",
  "GRAFT_MODEL",
  "GRAFT_OPENROUTER_MODEL",
  "ORCAROUTER_MODEL",
  "HOPSCOTCH_MODEL",
  "GRAFT_BASE_URL",
  "OPENROUTER_BASE_URL",
  "ORCAROUTER_BASE_URL",
  "HOPSCOTCH_BASE_URL",
] as const;

function clearConfigEnv(): () => void {
  const saved = new Map<string, string | undefined>();
  for (const key of CONFIG_ENV) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  return () => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

test("hopscotch: reuses OpenAI-compatible translation and labels as hopscotch", async () => {
  const { client, box } = fakeOpenAI(openAiResp());
  const m = new HopscotchChatModel({ apiKey: "x", model: "z-ai/glm-5.3", client });
  const res = await m.create({ messages: [{ role: "user", content: "hi" }], temperature: 0 });
  assert.equal(box.params.model, "z-ai/glm-5.3");
  assert.equal(box.params.temperature, 0); // OpenAI-compatible: temperature forwarded
  assert.equal(res.text, "ok");
  assert.equal(m.label, "hopscotch:z-ai/glm-5.3");
});

test("hopscotch: /v1/models auto-discovery returns the gateway's model ids", async () => {
  const client = {
    models: {
      list: async () => ({
        data: [{ id: "z-ai/glm-5.3" }, { id: "openai/gpt-4o-mini" }],
      }),
    },
  } as unknown as OpenAI;
  const ids = await listHopscotchModels({ apiKey: "x", client });
  assert.deepEqual(ids, ["z-ai/glm-5.3", "openai/gpt-4o-mini"]);
});

test("hopscotch: factory builds a HopscotchChatModel for provider 'hopscotch'", () => {
  const m = createChatModel({ provider: "hopscotch", apiKey: "x", model: "z-ai/glm-5.3" });
  assert.ok(m instanceof HopscotchChatModel);
  assert.equal(m.label, "hopscotch:z-ai/glm-5.3");
});

test("hopscotch: exposes the gateway base URL", () => {
  assert.equal(DEFAULT_HOPSCOTCH_BASE_URL, "https://api.hopscotchlabs.ai/v1");
});

test("hopscotch: resolveConfig defaults to the gateway and model, with env and config precedence", () => {
  const restore = clearConfigEnv();
  try {
    const defaults = resolveConfig({ provider: "hopscotch", apiKey: "k" });
    assert.equal(defaults.model, "z-ai/glm-5.3");
    assert.equal(defaults.baseUrl, DEFAULT_HOPSCOTCH_BASE_URL);

    process.env.HOPSCOTCH_API_KEY = "env-key";
    process.env.HOPSCOTCH_MODEL = "z-ai/glm-env";
    process.env.HOPSCOTCH_BASE_URL = "https://env.example/v1";
    const fromEnv = resolveConfig({ provider: "hopscotch" });
    assert.equal(fromEnv.apiKey, "env-key");
    assert.equal(fromEnv.model, "z-ai/glm-env");
    assert.equal(fromEnv.baseUrl, "https://env.example/v1");

    const explicit = resolveConfig({
      provider: "hopscotch",
      apiKey: "cfg-key",
      model: "z-ai/glm-cfg",
      baseUrl: "https://cfg.example/v1",
    });
    assert.equal(explicit.apiKey, "cfg-key");
    assert.equal(explicit.model, "z-ai/glm-cfg");
    assert.equal(explicit.baseUrl, "https://cfg.example/v1");
  } finally {
    restore();
  }
});
