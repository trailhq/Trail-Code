/**
 * Hopscotch transport. Hopscotch is an OpenAI-compatible LLM router that
 * serves provider-prefixed model ids (for example `z-ai/glm-5.3`) through one
 * API key. This reuses the OpenAI adapter's translation and points it at the
 * gateway by default, so users get the gateway address and `/v1/models`
 * auto-discovery without configuring a bare `openai` base URL and model by
 * hand.
 */
import OpenAI from "openai";
import { OpenAIChatModel, type OpenAIChatModelOptions } from "./openai.js";
import { transportRetries } from "./types.js";

/** Public endpoint of the Hopscotch AI gateway. */
export const DEFAULT_HOPSCOTCH_BASE_URL = "https://api.hopscotchlabs.ai/v1";

export type HopscotchChatModelOptions = OpenAIChatModelOptions;

/**
 * ChatModel backed by the Hopscotch gateway. Inherits every translation detail
 * from {@link OpenAIChatModel} (the gateway is OpenAI-compatible) and only
 * changes the defaults: the gateway base URL and a `hopscotch:<model>` label.
 */
export class HopscotchChatModel extends OpenAIChatModel {
  constructor(opts: HopscotchChatModelOptions) {
    super({
      ...opts,
      baseUrl: opts.baseUrl ?? DEFAULT_HOPSCOTCH_BASE_URL,
      label: opts.label ?? `hopscotch:${opts.model}`,
    });
  }
}

/**
 * Auto-discover the models the Hopscotch gateway can route to via `GET
 * /v1/models`. Returns the model ids so a caller can present/validate them
 * instead of hardcoding a model string. A stub `client` may be injected for tests.
 */
export async function listHopscotchModels(opts: {
  apiKey: string;
  baseUrl?: string;
  client?: OpenAI;
}): Promise<string[]> {
  const client =
    opts.client ??
    new OpenAI({
      apiKey: opts.apiKey,
      baseURL: opts.baseUrl ?? DEFAULT_HOPSCOTCH_BASE_URL,
      maxRetries: transportRetries(),
    });
  const res = await client.models.list();
  return res.data.map((m) => m.id);
}
