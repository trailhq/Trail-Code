/**
 * Network-free tests for the MartLLM provider. The MartLLM marketplace is
 * OpenAI-compatible, so the adapter reuses the OpenAI translation (verified in
 * llm-adapters.test.ts); here we assert the martllm-specific behavior: reuse
 * of that translation, the `martllm:` label, factory wiring, the default
 * base URL, and `/v1/models` auto-discovery. Stub clients mean no key and no
 * network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type OpenAI from "openai";
import {
  MartLLMChatModel,
  listMartLLMModels,
  DEFAULT_MARTLLM_BASE_URL,
} from "../src/ai/llm/martllm.js";
import { createChatModel } from "../src/ai/llm/factory.js";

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

test("martllm: reuses OpenAI-compatible translation and labels as martllm", async () => {
  const { client, box } = fakeOpenAI(openAiResp());
  const m = new MartLLMChatModel({ apiKey: "x", model: "deepseek/deepseek-v4.1-flash", client });
  const res = await m.create({ messages: [{ role: "user", content: "hi" }], temperature: 0 });
  assert.equal(box.params.model, "deepseek/deepseek-v4.1-flash");
  assert.equal(box.params.temperature, 0); // OpenAI-compatible: temperature forwarded
  assert.equal(res.text, "ok");
  assert.equal(m.label, "martllm:deepseek/deepseek-v4.1-flash");
});

test("martllm: /v1/models auto-discovery returns the gateway's model ids", async () => {
  const client = {
    models: {
      list: async () => ({
        data: [{ id: "deepseek/deepseek-v4.1-flash" }, { id: "vendor/future-model-2099" }],
      }),
    },
  } as unknown as OpenAI;
  const ids = await listMartLLMModels({ apiKey: "x", client });
  assert.deepEqual(ids, ["deepseek/deepseek-v4.1-flash", "vendor/future-model-2099"]);
});

test("martllm: factory builds a MartLLMChatModel for provider 'martllm'", () => {
  const m = createChatModel({ provider: "martllm", apiKey: "x", model: "deepseek/deepseek-v4.1-flash" });
  assert.ok(m instanceof MartLLMChatModel);
  assert.equal(m.label, "martllm:deepseek/deepseek-v4.1-flash");
});

test("martllm: exposes a default gateway base URL", () => {
  assert.equal(DEFAULT_MARTLLM_BASE_URL, "https://api.martllm.com/v1");
});
