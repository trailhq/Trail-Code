/**
 * OpenAI-compatible transport. Wraps the `openai` SDK pointed at any
 * OpenAI-compatible endpoint (OpenAI, OpenRouter, Fireworks, a LiteLLM proxy,
 * Groq, Together, DeepSeek, a local server, …) — the user picks the endpoint
 * with `baseUrl` and authenticates with their own key.
 *
 * This adapter reproduces graft's historical wire behavior exactly: temperature
 * is forwarded, cache breakpoints become `cache_control` content parts (which
 * OpenRouter forwards to Anthropic), and cached tokens are subtracted out of the
 * input count so {@link Usage.input} is uncached-only.
 *
 * Past that, everything here is tolerance rather than preference. An
 * OpenAI-compatible endpoint is a gateway whose own upstream calls can fail
 * while the HTTP status stays 200, and whose support for a forced `tool_choice`
 * — the one structured-output mechanism graft can rely on across providers —
 * ranges from exact to none. Each way that goes wrong gets its own narrow
 * recovery: {@link ProviderResponseError} for a 200 that is not a completion,
 * and a bounded rung ladder in {@link OpenAIChatModel.structured} for a
 * structured reply the endpoint answers some other way. None of it changes the
 * bytes on the wire for an endpoint that behaves.
 */
import OpenAI from "openai";
import { transportRetries } from "./types.js";
import { unwrapMarkdownFence } from "./recover-tool.js";
import type { ChatModel, ChatRequest, ChatResponse, ExtraBody, Message, ReasoningEffort, ToolCall, ToolSpec, Usage } from "./types.js";

const PROVIDER = "openai";
/** Synthetic tool used to coerce a plain JSON object out of `{ kind: "json" }`. */
const JSON_TOOL = "emit_json";

/** How one attempt asks for the tool the caller needs. See the rung ladder. */
type ToolChoiceMode = "forced" | "required" | "auto";

/** Backoff before re-sending a 200 that carried an error instead of a completion. */
const EMPTY_RESPONSE_BACKOFF_MS = [500, 1000, 2000, 4000, 8000];

/** How many nested emulated `{name, parameters}` wrappers to unwrap before stopping. */
const MAX_UNWRAP_DEPTH = 2;

/** Stand-in id for a payload lifted out of `content` — no wire call ever had one. */
const CONTENT_CALL_ID = "from-content";

/**
 * Endpoints already seen to answer a forced `tool_choice` with something other
 * than a tool call, keyed `<baseUrl>|<model>`. Process-local on purpose: it
 * describes one gateway's current behaviour, the rung that works costs at most
 * one extra call, and the next run re-probes for free.
 *
 * Two observations are proof, because neither survives a retry: a reply the
 * endpoint did serve that just doesn't carry the asked-for call (prose where a
 * tool call was forced), and — counted over {@link forcedFallbackThreshold}
 * separate calls by {@link forcedToolChoiceRescues} — errored bodies on every
 * forced-family rung of a call that a lower rung then answered.
 */
const forcedToolChoiceIgnored = new Set<string>();

/**
 * Rescued calls per `<baseUrl>|<model>`: structured calls where every
 * forced-family rung failed with an errored body and the final "auto" rung then
 * answered. One such call is a hiccup — the upstream behind the gateway may
 * already be back, and a healthy endpoint must not spend the rest of the run
 * on the slow rungs — so the downgrade waits for
 * {@link forcedFallbackThreshold} of them, and a forced call that succeeds
 * resets the count.
 */
const forcedToolChoiceRescues = new Map<string, number>();

/**
 * Rescued calls it takes to stop probing the forced rung on an endpoint +
 * model (`GRAFT_LLM_FORCED_RESCUES`). Two by default: the first errored body
 * says the endpoint's upstream blinked; a second call walking the same ladder
 * to the same answer says the endpoint itself cannot serve the ask.
 */
function forcedFallbackThreshold(): number {
  const raw = Number(process.env.GRAFT_LLM_FORCED_RESCUES);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 2;
}

export interface OpenAIChatModelOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  /** Stable manifest label; defaults to `openai:<model>`. */
  label?: string;
  /** Extra default headers (e.g. OpenRouter's `X-Title`). */
  headers?: Record<string, string>;
  /**
   * Hidden-reasoning budget for reasoning-capable models. Set "none" when a
   * server silently spends the whole max_tokens budget on reasoning and returns
   * empty content. Omitted by default, leaving the model's own default in force.
   */
  reasoningEffort?: ReasoningEffort;
  /**
   * Provider-specific parameters merged into the request body, for a parameter
   * the OpenAI schema has no name for. See {@link ExtraBody}.
   */
  extraBody?: ExtraBody;
  /** Inject a pre-built client (tests pass a stub; production omits it). */
  client?: OpenAI;
  /** Wait between retries of a 200-that-is-an-error (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
}

type ChatParams = OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming;
type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

/** A text content part, optionally carrying a cache breakpoint (OpenRouter passthrough). */
function textPart(text: string, cache: boolean | undefined) {
  return cache
    ? [{ type: "text" as const, text, cache_control: { type: "ephemeral" as const } }]
    : text;
}

function toChatMessage(m: Message): ChatMessage {
  switch (m.role) {
    case "system":
      return { role: "system", content: textPart(m.content, m.cacheBreakpoint) } as ChatMessage;
    case "user":
      return { role: "user", content: textPart(m.content, m.cacheBreakpoint) } as ChatMessage;
    case "tool":
      return {
        role: "tool",
        tool_call_id: m.toolCallId ?? "",
        content: textPart(m.content, m.cacheBreakpoint),
      } as ChatMessage;
    case "assistant": {
      if (m.providerRaw?.provider === PROVIDER) return m.providerRaw.raw as ChatMessage;
      const tool_calls = m.toolCalls?.map((tc) => ({
        id: tc.id,
        type: "function" as const,
        function: { name: tc.name, arguments: JSON.stringify(tc.args ?? {}) },
      }));
      return {
        role: "assistant",
        content: m.content || null,
        ...(tool_calls?.length ? { tool_calls } : {}),
      } as ChatMessage;
    }
  }
}

function toChatTool(t: ToolSpec): OpenAI.Chat.Completions.ChatCompletionTool {
  return { type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } };
}

/**
 * Some OpenAI-compatible servers — LM Studio's local server, at least as of
 * 2026 — reject the object form of `tool_choice` outright with a 400
 * ("Invalid tool_choice type: 'object'. Supported string values: none, auto,
 * required"), even though the upstream OpenAI spec allows it.
 */
function isRejectedObjectToolChoice(err: unknown): boolean {
  return (
    err instanceof OpenAI.APIError &&
    err.status === 400 &&
    /tool_choice/i.test(String((err as { message?: string }).message ?? ""))
  );
}

/**
 * Newer reasoning-family models (o1/o3/o4, the gpt-5.x line, …) reject the
 * classic `max_tokens` param outright and require `max_completion_tokens`
 * instead, even though both are still in wide use across OpenAI-compatible
 * servers. Detect the specific 400 rather than guessing from the model name,
 * so older endpoints that still expect `max_tokens` are untouched.
 */
function isRejectedMaxTokens(err: unknown): boolean {
  return (
    err instanceof OpenAI.APIError &&
    err.status === 400 &&
    /max_tokens.*not supported.*max_completion_tokens/i.test(String((err as { message?: string }).message ?? ""))
  );
}

/** Same reasoning-family models: temperature is fixed at 1, not caller-settable. */
function isRejectedTemperature(err: unknown): boolean {
  return (
    err instanceof OpenAI.APIError &&
    err.status === 400 &&
    /temperature.*does not support/i.test(String((err as { message?: string }).message ?? ""))
  );
}

/**
 * Same models again: function tools are rejected on /v1/chat/completions while
 * the model's default reasoning effort is active. The API's own error message
 * names the fix — `reasoning_effort: "none"` — so apply exactly that.
 *
 * DeepSeek's v4 line refuses the same combination ("Thinking mode does not
 * support this tool_choice") for every tool_choice except "auto", and accepts
 * the identical `reasoning_effort: "none"` remedy. Matching both phrasings here
 * keeps a forced tool_choice working rather than degrading it to "auto", which
 * would leave the model free not to call the tool the caller asked for.
 */
function isRejectedToolsWithReasoning(err: unknown): boolean {
  const message = String((err as { message?: string }).message ?? "");
  return (
    err instanceof OpenAI.APIError &&
    err.status === 400 &&
    (/function tools with reasoning_effort/i.test(message) ||
      /thinking mode does not support this tool_choice/i.test(message))
  );
}

/**
 * A 200 that is not a completion.
 *
 * A proxy in front of a model can answer HTTP 200 with
 * `{"error": {...}}` and no `choices` when the upstream call fails, because the
 * failure belongs to a server the proxy itself did not talk to. The SDK's retry
 * policy only ever sees the status, so it returns that body as a success, and
 * the first `choices[0]` used to turn it into a TypeError naming nothing a user
 * could act on. Retryable by construction — the request was never served — and
 * carrying the provider's own message and code so the failure that does reach
 * the caller says what the endpoint said.
 */
export class ProviderResponseError extends Error {
  /** The status the provider actually sent. 200: that is the whole surprise. */
  readonly status = 200;
  /** Always true — the same request can succeed on a later attempt. */
  readonly retryable = true;
  constructor(
    message: string,
    /** The provider's own error code, when the body carried one. */
    readonly code?: string | number,
  ) {
    super(message);
    this.name = "ProviderResponseError";
  }
}

/**
 * The completion inside a 200 body, or a typed error saying what came back
 * instead. The only gate onto the response fields: no caller downstream of it
 * may touch `choices` before this has decided the body holds one.
 */
function completionOrThrow(resp: unknown): OpenAI.Chat.Completions.ChatCompletion {
  const body = resp as { choices?: unknown; error?: unknown } | null | undefined;
  const err = body?.error as { message?: unknown; code?: unknown } | undefined;
  if (err) {
    const message =
      typeof err.message === "string" && err.message.trim()
        ? err.message
        : "the provider returned an error body with no choices";
    const code = typeof err.code === "string" || typeof err.code === "number" ? err.code : undefined;
    throw new ProviderResponseError(message, code);
  }
  if (!Array.isArray(body?.choices) || body.choices.length === 0) {
    throw new ProviderResponseError("the provider returned a successful response with no choices");
  }
  return body as OpenAI.Chat.Completions.ChatCompletion;
}

/**
 * A JSON value the model wrote into `content` instead of a tool call: fenced or
 * bare, or wrapped in a sentence around it. Object before array, the same order
 * the content recovery in ./recover-tool.ts uses, so both agree on what a
 * half-written reply contains.
 */
function jsonFromContent(text: string): unknown {
  const raw = unwrapMarkdownFence((text ?? "").trim());
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    /* a sentence around the payload — try the outermost braces/brackets */
  }
  for (const [open, close] of [
    ["{", "}"],
    ["[", "]"],
  ] as const) {
    const start = raw.indexOf(open);
    const end = raw.lastIndexOf(close);
    if (start < 0 || end <= start) continue;
    try {
      return JSON.parse(raw.slice(start, end + 1));
    } catch {
      /* not a single well-formed value — the caller judges it as prose */
    }
  }
  return undefined;
}

/**
 * The `{name, parameters|arguments|args}` call a model wrote into `content`
 * instead of `tool_calls` (#129) — alone, emulated in an array, or wrapped in a
 * sentence — and failing that a plain JSON object, which is what a gateway that
 * ignored a forced `tool_choice` writes when one tool was offered.
 *
 * Deliberately conservative: only the tool the caller named is accepted, and
 * the caller still validates the shape it asked for.
 */
function payloadFromContent(text: string, toolName: string, depth = 0): Record<string, unknown> | undefined {
  const value = jsonFromContent(text);
  if (!value || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = item && typeof item === "object" ? payloadOf(item as Record<string, unknown>, toolName, depth) : undefined;
      if (hit) return hit;
    }
    return undefined;
  }
  return payloadOf(value as Record<string, unknown>, toolName, depth);
}

/** One emulated call object, at whatever depth of nesting it sits. */
function payloadOf(obj: Record<string, unknown>, toolName: string, depth: number): Record<string, unknown> | undefined {
  // A wrapper naming a different tool is not this caller's payload.
  if (typeof obj.name === "string" && obj.name !== toolName) return undefined;
  const params = obj.parameters ?? obj.arguments ?? obj.args;
  if (params === undefined) return Object.keys(obj).length ? obj : undefined;
  const parsed = typeof params === "string" ? tryParse(params) : params;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  return depth < MAX_UNWRAP_DEPTH
    ? payloadOf(parsed as Record<string, unknown>, toolName, depth + 1)
    : (parsed as Record<string, unknown>);
}

function tryParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

/**
 * Body keys this adapter owns, and the only ones a passthrough may not set.
 * `messages`/`tools`/`tool_choice` carry the structured-output coercion the
 * caller asked for, `model` is what the graph manifest label is built from, and
 * `stream` would change the response shape out from under {@link fromResponse}.
 * Everything else is the caller's business — including `temperature` and
 * `reasoning_effort`, where overriding graft's value is the point.
 */
const RESERVED_BODY_KEYS = new Set(["model", "messages", "tools", "tool_choice", "stream"]);

/**
 * Keys that would reach an object's prototype rather than its own properties
 * when the passthrough is merged with `Object.assign`. `JSON.parse` keeps
 * `"__proto__"` as an own key, so a body parsed from `GRAFT_LLM_EXTRA_BODY` can
 * carry one; assigning it would replace the request's prototype instead of
 * adding a field.
 */
const PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Drop reserved keys once, at construction, rather than per request: a
 * passthrough is set once for a whole run, so a silent drop on every call would
 * either say nothing or say it thousands of times. Warn and continue instead of
 * throwing — the rest of the body is still what the caller's gateway needs.
 */
function sanitizeExtraBody(extra: ExtraBody | undefined, label: string): ExtraBody | undefined {
  if (!extra) return undefined;
  const kept: ExtraBody = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(extra)) {
    if (RESERVED_BODY_KEYS.has(key) || PROTOTYPE_KEYS.has(key)) dropped.push(key);
    else kept[key] = value;
  }
  if (dropped.length > 0) {
    console.warn(`graft: ignoring reserved extra-body key(s) for ${label}: ${dropped.join(", ")}`);
  }
  return Object.keys(kept).length > 0 ? kept : undefined;
}

export class OpenAIChatModel implements ChatModel {
  readonly label: string;
  private client: OpenAI;
  private model: string;
  private sleep: (ms: number) => Promise<void>;
  /** Key into {@link forcedToolChoiceIgnored}: one entry per endpoint + model. */
  private choiceKey: string;
  private forcedIgnored: boolean;
  private reasoningEffort?: ReasoningEffort;
  private extraBody?: ExtraBody;

  constructor(opts: OpenAIChatModelOptions) {
    this.model = opts.model;
    this.label = opts.label ?? `${PROVIDER}:${opts.model}`;
    this.sleep = opts.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    this.choiceKey = `${opts.baseUrl ?? ""}|${opts.model}`;
    this.forcedIgnored = forcedToolChoiceIgnored.has(this.choiceKey);
    this.reasoningEffort = opts.reasoningEffort;
    this.extraBody = sanitizeExtraBody(opts.extraBody, this.label);
    this.client =
      opts.client ??
      new OpenAI({
        apiKey: opts.apiKey,
        baseURL: opts.baseUrl,
        defaultHeaders: opts.headers,
        maxRetries: transportRetries(),
      });
  }

  async create(req: ChatRequest): Promise<ChatResponse> {
    const messages = req.messages.map(toChatMessage);
    const tools = req.tools ? req.tools.map(toChatTool) : undefined;
    const params: ChatParams = { model: this.model, messages };
    if (req.temperature !== undefined) params.temperature = req.temperature;
    if (req.maxTokens !== undefined) params.max_tokens = req.maxTokens;
    // Sent up front, unlike the reasoning fallback in createChatCompletion: that
    // one reacts to a 400, but a server can instead accept the request and return
    // 200 with empty content, having spent the whole max_tokens budget on hidden
    // reasoning (LM Studio does this). Nothing throws, so no catch-based fallback
    // can reach it - the caller has to be able to say "no reasoning" up front.
    if (this.reasoningEffort !== undefined) params.reasoning_effort = this.reasoningEffort;

    const fmt = req.responseFormat ?? { kind: "text" };
    // The tool whose call answers the request, and the format that needs one.
    let structured: { tool: string; kind: "json" | "tool" } | null = null;
    if (fmt.kind === "json") {
      // Coerce JSON via a forced synthetic tool — the one structured-output
      // mechanism shared with Anthropic (no reliance on `response_format`).
      params.tools = [
        ...(tools ?? []),
        { type: "function", function: { name: JSON_TOOL, description: "Return the answer as a JSON object.", parameters: { type: "object", additionalProperties: true } } },
      ];
      structured = { tool: JSON_TOOL, kind: "json" };
    } else if (fmt.kind === "tool") {
      params.tools = tools;
      structured = { tool: fmt.name, kind: "tool" };
    } else if (tools) {
      params.tools = tools;
    }

    // Merged last, so a caller who names a key graft also sets — reasoning_effort
    // and temperature are the ones that matter — gets their value on the wire.
    // That is the whole point of the escape hatch: the stack in front of the
    // model, not this adapter, is what decides which spelling actually works.
    if (this.extraBody) Object.assign(params as unknown as Record<string, unknown>, this.extraBody);

    if (!structured) return this.fromResponse(await this.complete(params, true), "text");
    return this.structured(params, structured.tool, structured.kind);
  }

  /**
   * A structured reply, however the endpoint is willing to produce one.
   *
   * A forced `tool_choice` is the only structured-output mechanism graft can
   * rely on across providers, and it is the least portable corner of the
   * OpenAI-compatible spec: an endpoint can reject the object form (handled one
   * layer down), answer 200 with an error object, or quietly answer in prose.
   * So walk a bounded ladder — the object form, then `"required"`, then
   * `"auto"` with the tool named in the prompt — and take the payload from
   * `content` if that is where it landed. `"required"` only stands in for the
   * object form when one tool was offered, the same rule the 400 fallback
   * applies: with several tools it would let the model pick freely rather than
   * honour the caller's choice.
   *
   * An endpoint that honours the forced form never sees rung two — the first
   * attempt answers the question and the ladder ends.
   *
   * An errored body is a weaker signal than a served-but-wrong reply, since it
   * may belong to an upstream that a retry would reach, so it never downgrades
   * on its own: it is counted instead. A call where every forced-family rung
   * failed that way and the final "auto" rung then answered is a rescue, and
   * the second rescue with no successful forced call in between is the
   * endpoint's pattern, not its upstream's — that, and only that, switches
   * later calls straight to "auto".
   */
  private async structured(base: ChatParams, tool: string, kind: "json" | "tool"): Promise<ChatResponse> {
    const rungs: ToolChoiceMode[] = this.forcedIgnored
      ? ["auto"]
      : base.tools?.length === 1
        ? ["forced", "required", "auto"]
        : ["forced", "auto"];

    // How many rungs of this call have answered with an errored body so far.
    // The rescue judgement needs the whole call: forced-family rungs errored,
    // and the rung that finally answered being the one below all of them.
    let erroredAbove = 0;

    for (const rung of rungs.slice(0, -1)) {
      let res: ChatResponse;
      try {
        // No empty-response retry on a rung with a successor: changing the ask
        // is a better next move than re-sending a request the endpoint cannot
        // serve, and it costs the same one call.
        res = this.fromResponse(await this.complete(this.attempt(base, rung, tool), false), kind);
      } catch (err) {
        if (!(err instanceof ProviderResponseError)) throw err;
        erroredAbove += 1;
        continue;
      }
      if (this.delivered(res, kind, tool)) {
        // The forced rung answering is the strongest counter-evidence there
        // is: whatever errored bodies came before, this endpoint serves the
        // ask, and the count starts over.
        if (rung === "forced") forcedToolChoiceRescues.delete(this.choiceKey);
        return fromContentAsPayload(res, kind, tool);
      }
      this.rememberForcedIgnored();
    }

    // Last rung: "auto" plus the tool named in the prompt, retried on an
    // errored body. Whatever comes back is the answer — the payload from
    // `content` when that is where it landed, the raw reply otherwise, so the
    // caller's own miss classification still sees exactly what the model said.
    const last = this.fromResponse(await this.complete(this.attempt(base, "auto", tool), true), kind);
    if (this.delivered(last, kind, tool) && erroredAbove === rungs.length - 1) this.noteForcedRescue();
    return fromContentAsPayload(last, kind, tool);
  }

  /** One rung: the forced object form, its equivalent string form, or "auto" plus a prompt. */
  private attempt(base: ChatParams, rung: ToolChoiceMode, tool: string): ChatParams {
    if (rung === "forced") return { ...base, tool_choice: { type: "function", function: { name: tool } } };
    if (rung === "required") return { ...base, tool_choice: "required" };
    return { ...base, tool_choice: "auto", messages: withToolInstruction(base.messages, tool) };
  }

  /** Did the reply carry the payload the caller forced a tool for? */
  private delivered(res: ChatResponse, kind: "json" | "tool", tool: string): boolean {
    if (kind === "json") return jsonFromContent(res.text) !== undefined;
    return res.toolCalls.some((c) => c.name === tool) || payloadFromContent(res.text, tool) !== undefined;
  }

  /**
   * One more rescued call for this endpoint + model. When the count reaches
   * the threshold with no successful forced call in between, the endpoint is
   * marked the same way a served-but-wrong reply marks it.
   */
  private noteForcedRescue(): void {
    if (this.forcedIgnored) return;
    const rescues = (forcedToolChoiceRescues.get(this.choiceKey) ?? 0) + 1;
    forcedToolChoiceRescues.set(this.choiceKey, rescues);
    if (rescues >= forcedFallbackThreshold()) this.rememberForcedIgnored();
  }

  /**
   * Remember, for this process, that the endpoint did not answer a forced
   * `tool_choice` with a tool call, so later requests go straight to the rung
   * that works. Logged once per endpoint + model — the set is shared by every
   * instance, so a second adapter for the same endpoint never repeats it: it
   * changes the bytes on the wire, which is exactly what someone reading a
   * failing build needs told.
   */
  private rememberForcedIgnored(): void {
    this.forcedIgnored = true;
    if (forcedToolChoiceIgnored.has(this.choiceKey)) return;
    forcedToolChoiceIgnored.add(this.choiceKey);
    console.error(
      `⚠ ${this.label}: the endpoint did not honor a forced tool_choice — asking for the tool in the prompt instead (tool_choice "auto") for the rest of this run.`,
    );
  }

  /**
   * One completion, with the transport's retry policy extended to a 200 that
   * carried an error instead of one. The SDK retries 429, 5xx and connection
   * failures but never a successful status, and that body is the endpoint
   * reporting a failed upstream call — the same judgement, so the same
   * `GRAFT_LLM_RETRIES` budget and backoff apply, and the typed error is what
   * reaches the caller once that budget is spent.
   */
  private async complete(params: ChatParams, retryErroredBody: boolean): Promise<OpenAI.Chat.Completions.ChatCompletion> {
    const retries = retryErroredBody ? transportRetries() : 0;
    for (let attempt = 0; ; attempt++) {
      let failure: ProviderResponseError;
      try {
        return completionOrThrow(await this.createChatCompletion(params));
      } catch (err) {
        if (!(err instanceof ProviderResponseError)) throw err;
        failure = err;
      }
      if (attempt >= retries) throw failure;
      const wait = EMPTY_RESPONSE_BACKOFF_MS[Math.min(attempt, EMPTY_RESPONSE_BACKOFF_MS.length - 1)]!;
      await this.sleep(wait);
    }
  }

  /**
   * Wraps `chat.completions.create` with a narrow, safe fallback: if the
   * server rejects an object-form `tool_choice` and exactly one tool was
   * offered, "required" is behaviorally identical (the model has nothing
   * else to pick), so retry once with the string form instead of failing
   * the whole build. Left alone when more than one tool is offered, since
   * "required" would then let the model choose freely instead of the
   * caller-specified tool — that ambiguity isn't safe to paper over
   * automatically.
   */
  private async createChatCompletion(params: ChatParams): Promise<OpenAI.Chat.Completions.ChatCompletion> {
    let attempt = params;
    // Bounded: one retry per known incompatibility below, never an open loop.
    for (let i = 0; i < 4; i++) {
      try {
        return await this.client.chat.completions.create(attempt);
      } catch (err) {
        // Checked before the tool_choice fallback below: a reasoning refusal
        // also names tool_choice, and turning reasoning off keeps the caller's
        // chosen tool instead of loosening the choice to work around it.
        if (isRejectedToolsWithReasoning(err) && attempt.reasoning_effort === undefined) {
          attempt = { ...attempt, reasoning_effort: "none" } as ChatParams;
          continue;
        }
        if (isRejectedObjectToolChoice(err) && typeof attempt.tool_choice === "object" && attempt.tools?.length === 1) {
          attempt = { ...attempt, tool_choice: "required" };
          continue;
        }
        if (isRejectedMaxTokens(err) && attempt.max_tokens !== undefined) {
          const { max_tokens, ...rest } = attempt;
          attempt = { ...rest, max_completion_tokens: max_tokens } as ChatParams;
          continue;
        }
        if (isRejectedTemperature(err) && attempt.temperature !== undefined) {
          const { temperature, ...rest } = attempt;
          attempt = rest as ChatParams;
          continue;
        }
        throw err;
      }
    }
    return this.client.chat.completions.create(attempt);
  }

  /**
   * Normalize provider message content to the plain text representation
   * expected by the rest of Graft. Some OpenAI-compatible providers
   * (observed with GLM-5.3 hosted on Mistral's platform) return content as
   * structured content parts, e.g. `[{ type: "text", text: "..." }]`,
   * instead of a plain string — this path in Graft assumed the latter.
   */
  private static contentToText(content: unknown): string {
    if (typeof content === "string") return content;
    if (content == null) return "";
    if (Array.isArray(content)) {
      return content
        .filter((part) => part?.type === "text" || typeof part === "string")
        .map((part) => (typeof part === "string" ? part : (part.text ?? "")))
        .join("");
    }
    // An unrecognized shape is a signal worth surfacing loudly rather than
    // silently coercing to "" or "[object Object]" — that hides a future
    // provider format change instead of flagging it.
    throw new Error(`Unsupported message.content type from provider: ${typeof content}`);
  }

  private fromResponse(
    resp: OpenAI.Chat.Completions.ChatCompletion,
    format: "text" | "json" | "tool",
  ): ChatResponse {
    // `resp` came through `completionOrThrow`, so `choices` holds at least one
    // entry by now: this is a peek at the first one, not a dereference of a
    // possibly-missing array.
    const choice = resp.choices[0];
    const msg = choice?.message;
    const rawCalls = (msg?.tool_calls ?? []).filter(
      (c): c is OpenAI.Chat.Completions.ChatCompletionMessageToolCall & { type: "function" } =>
        c.type === "function",
    );
    const parse = (s: string): unknown => {
      try {
        return JSON.parse(s || "{}");
      } catch {
        return {};
      }
    };

    let text = OpenAIChatModel.contentToText(msg?.content);
    let toolCalls: ToolCall[] = rawCalls.map((c) => ({
      id: c.id,
      name: c.function.name,
      args: parse(c.function.arguments),
    }));

    if (format === "json") {
      // Surface the synthetic tool's object as JSON text; hide it from `toolCalls`.
      const jsonCall = toolCalls.find((c) => c.name === JSON_TOOL);
      if (jsonCall) text = JSON.stringify(jsonCall.args);
      toolCalls = toolCalls.filter((c) => c.name !== JSON_TOOL);
    }

    return {
      text,
      toolCalls,
      usage: normalizeUsage(resp.usage),
      stopReason: choice?.finish_reason ?? null,
      assistant: {
        role: "assistant",
        content: OpenAIChatModel.contentToText(msg?.content),
        toolCalls: toolCalls.length ? toolCalls : undefined,
        providerRaw: { provider: PROVIDER, raw: msg },
      },
    };
  }
}

/**
 * Name the tool in a system turn of its own, so an "auto" rung has something to
 * act on. A separate message leaves every part the caller wrote — including a
 * cache breakpoint — byte-for-byte as it was, so this costs no cache.
 */
function withToolInstruction(messages: ChatMessage[], tool: string): ChatMessage[] {
  const line: ChatMessage = {
    role: "system",
    content: `Answer by calling the ${tool} tool. Put your entire answer in that tool's arguments and reply with nothing else.`,
  } as ChatMessage;
  // After the last system turn, or first when the caller sent none.
  const at = messages.map((m) => m.role).lastIndexOf("system") + 1;
  return [...messages.slice(0, at), line, ...messages.slice(at)];
}

/**
 * An accepted rung's answer, put in the shape the caller asked for. A model that
 * ignored a forced `tool_choice` often produced the payload anyway, as text
 * (#129) — so surface it as the JSON text a `{ kind: "json" }` caller expects,
 * or as a call to the named tool a `{ kind: "tool" }` caller expects, rather
 * than reporting an empty turn. A reply with no recognizable payload is passed
 * through untouched, so the caller's own miss classification still sees exactly
 * what the model said.
 */
function fromContentAsPayload(res: ChatResponse, kind: "json" | "tool", tool: string): ChatResponse {
  if (kind === "json") {
    const value = jsonFromContent(res.text);
    if (value === undefined) return res;
    const text = JSON.stringify(value);
    return { ...res, text, assistant: { ...res.assistant, content: text } };
  }
  if (res.toolCalls.some((c) => c.name === tool)) return res;
  const args = payloadFromContent(res.text, tool);
  if (!args) return res;
  const call: ToolCall = { id: CONTENT_CALL_ID, name: tool, args };
  return {
    ...res,
    toolCalls: [...res.toolCalls, call],
    assistant: { ...res.assistant, toolCalls: [...(res.assistant.toolCalls ?? []), call] },
  };
}

/** Cached tokens are inside `prompt_tokens`; subtract so `input` is uncached-only. */
function normalizeUsage(u: OpenAI.Completions.CompletionUsage | undefined): Usage {
  const prompt = u?.prompt_tokens ?? 0;
  const cacheRead = u?.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    input: Math.max(0, prompt - cacheRead),
    output: u?.completion_tokens ?? 0,
    cacheRead,
    cacheCreate: 0,
  };
}
