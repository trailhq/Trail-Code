/**
 * MartLLM transport. The MartLLM marketplace speaks the OpenAI-compatible wire format,
 * so this reuses the OpenAI adapter's request/response translation and simply
 * points it at `https://api.martllm.com/v1`. As with `litellm`, the value over a
 * bare `openai` provider is a first-class named provider: a default base URL and
 * `/v1/models` auto-discovery (see {@link listMartLLMModels}) for the models the
 * marketplace currently lists.
 */
import OpenAI from "openai";
import { OpenAIChatModel, type OpenAIChatModelOptions } from "./openai.js";
import { transportRetries } from "./types.js";

/** Public endpoint of the MartLLM API marketplace. */
export const DEFAULT_MARTLLM_BASE_URL = "https://api.martllm.com/v1";

export type MartLLMChatModelOptions = OpenAIChatModelOptions;

/**
 * ChatModel backed by the MartLLM marketplace. Inherits every translation detail
 * from {@link OpenAIChatModel} (the gateway is OpenAI-compatible) and only
 * changes the defaults: the marketplace base URL and a `martllm:<model>` label.
 */
export class MartLLMChatModel extends OpenAIChatModel {
  constructor(opts: MartLLMChatModelOptions) {
    super({
      ...opts,
      baseUrl: opts.baseUrl ?? DEFAULT_MARTLLM_BASE_URL,
      label: opts.label ?? `martllm:${opts.model}`,
    });
  }
}

/**
 * Auto-discover the models the MartLLM gateway can route to via `GET
 * /v1/models`. Returns the model ids so a caller can present/validate them
 * instead of hardcoding a model string. A stub `client` may be injected for tests.
 */
export async function listMartLLMModels(opts: {
  apiKey: string;
  baseUrl?: string;
  client?: OpenAI;
}): Promise<string[]> {
  const client =
    opts.client ??
    new OpenAI({
      apiKey: opts.apiKey,
      baseURL: opts.baseUrl ?? DEFAULT_MARTLLM_BASE_URL,
      maxRetries: transportRetries(),
    });
  const res = await client.models.list();
  return res.data.map((m) => m.id);
}
