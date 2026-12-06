import type { CorpusItem } from "@chester-hill-solutions/corpus";
import { providerJsonOnce, ProviderJsonError, type ProviderJsonPhase } from './provider-json';

/**
 * BYOK chat: retrieval, then the caller's own model.
 *
 * Two properties this module exists to guarantee.
 *
 * **The caller pays for generation, and the key never lands here.** The key arrives
 * in a header on one request, goes to the provider, and is not logged, not persisted,
 * not recorded in the usage ledger, and never included in an error. The product's
 * marginal cost is retrieval, which is already a rounding error, so the business is
 * an index business rather than a token business.
 *
 * **The licence gate runs before the prompt is built, not after the model answers.**
 * A cite-only corpus reaches the model as the excerpt the gate already permitted —
 * never the full text — and the instructions tell the model to quote it rather than
 * transform it. A summary of Crown-copyright debate is a derivative of it, and this
 * is the difference between a chat surface and a licence incident.
 */

export type ByokProvider = "anthropic" | "openai" | "google" | "opencode-zen";

export interface ProviderSpec {
  label: string;
  /** Default model when the caller does not name one. */
  defaultModel: string;
  endpoint(model: string): string;
  headers(apiKey: string): Record<string, string>;
  body(input: { system: string; messages: { role: string; content: string }[]; model: string; maxTokens: number }): unknown;
  parse(body: unknown): string;
}

export const OPENCODE_ZEN_MODEL = "claude-haiku-4-5";
export const OPENCODE_ZEN_DEEPSEEK_MODEL = "deepseek-v4.1-flash";
export const OPENCODE_ZEN_MODEL_ERROR = `OpenCode Zen supports only ${OPENCODE_ZEN_MODEL} and ${OPENCODE_ZEN_DEEPSEEK_MODEL}.`;
export const BYOK_LIMITS = { timeoutMs: 30_000, responseBytes: 256 * 1024 } as const;
export const OPENCODE_ZEN_LIMITS = BYOK_LIMITS;
const OPENCODE_ZEN_ENDPOINT = "https://opencode.ai/inference/anthropic/v1/messages";
const OPENCODE_ZEN_COMPLETIONS_ENDPOINT = "https://opencode.ai/inference/openai/v1/chat/completions";

/**
 * Closed diagnostic codes for chat response-validation rejections.
 *
 * Every code is a branch-selected constant assigned by our own validation
 * branches. Codes must never be derived from answer text, destination URLs,
 * provider payloads or key material, and no caught cause is retained when a
 * code is propagated. Successful responses carry no code.
 */
export const GENERATION_VALIDATION_CODES = [
  'provider-shape',
  'empty-answer',
  'prohibited-content',
  'no-links',
  'destination-mismatch',
  'malformed-markdown',
  'unsupported-destination',
  'citation-invalid',
] as const;

export type GenerationValidationCode = (typeof GENERATION_VALIDATION_CODES)[number];

export function isGenerationValidationCode(value: unknown): value is GenerationValidationCode {
  return typeof value === 'string' && (GENERATION_VALIDATION_CODES as readonly string[]).includes(value);
}

/**
 * Internal validation rejection carrying only a closed diagnostic code.
 * The public message is unchanged, and provider-json discards this error;
 * chatByok captures the code in its own closure before rethrowing generically.
 */
export class GenerationValidationError extends Error {
  readonly validationCode: GenerationValidationCode;
  constructor(validationCode: GenerationValidationCode) {
    super('Invalid generation response.');
    this.name = 'GenerationValidationError';
    this.validationCode = isGenerationValidationCode(validationCode) ? validationCode : 'citation-invalid';
  }
}

export interface GenerationFailure {
  provider: ByokProvider;
  phase: ProviderJsonPhase;
  upstreamStatus?: number;
  validationCode?: GenerationValidationCode;
}

/** Domain tag: a retrieval provider failure must never become generation metadata. */
export class GenerationFailureError extends Error implements GenerationFailure {
  readonly phase: ProviderJsonPhase;
  readonly upstreamStatus?: number;
  readonly validationCode?: GenerationValidationCode;
  constructor(readonly provider: ByokProvider, failure: ProviderJsonError, validationCode?: GenerationValidationCode) {
    super('The generation call failed.');
    this.name = 'GenerationFailureError';
    this.phase = failure.phase;
    this.upstreamStatus = failure.httpStatus;
    // Only response-validation failures carry a code. A code captured before
    // a deadline overrun must not leak onto a timeout or other phase.
    if (failure.phase === 'response-validation' && isGenerationValidationCode(validationCode)) {
      this.validationCode = validationCode;
    }
  }
}

const anthropicBody: ProviderSpec["body"] = ({ system, messages, model, maxTokens }) => ({
  model,
  max_tokens: maxTokens,
  system,
  messages: messages.map((m) => ({ role: m.role, content: m.content })),
});
function providerRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
const invalidGenerationResponse = () => new GenerationValidationError('provider-shape');
const anthropicText: ProviderSpec["parse"] = (body) => {
  if (!providerRecord(body) || !Array.isArray(body['content'])) throw invalidGenerationResponse();
  const text: string[] = [];
  for (const part of body['content']) {
    if (!providerRecord(part) || typeof part['type'] !== 'string') throw invalidGenerationResponse();
    if (part['type'] === 'text') {
      if (typeof part['text'] !== 'string') throw invalidGenerationResponse();
      text.push(part['text']);
    }
  }
  return text.join('\n').trim();
};

export const PROVIDERS: Record<ByokProvider, ProviderSpec> = {
  anthropic: {
    label: "Anthropic",
    defaultModel: "claude-sonnet-4-5",
    endpoint: () => "https://api.anthropic.com/v1/messages",
    headers: (apiKey) => ({
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    }),
    body: anthropicBody,
    parse: anthropicText,
  },
  openai: {
    label: "OpenAI",
    defaultModel: "gpt-4.1-mini",
    endpoint: () => "https://api.openai.com/v1/chat/completions",
    headers: (apiKey) => ({
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    }),
    body: ({ system, messages, model, maxTokens }) => ({
      model,
      max_tokens: maxTokens,
      messages: [{ role: "system", content: system }, ...messages.map((m) => ({ role: m.role, content: m.content }))],
    }),
    parse: (body) => {
      if (!providerRecord(body) || !Array.isArray(body['choices'])) throw invalidGenerationResponse();
      const choice: unknown = body['choices'][0];
      if (!providerRecord(choice) || !providerRecord(choice['message']) || typeof choice['message']['content'] !== 'string') throw invalidGenerationResponse();
      return choice['message']['content'].trim();
    },
  },
  google: {
    label: "Google",
    defaultModel: "gemini-2.5-flash",
    endpoint: (model) =>
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    headers: (apiKey) => ({ "content-type": "application/json", "x-goog-api-key": apiKey }),
    body: ({ system, messages, maxTokens }) => ({
      systemInstruction: { parts: [{ text: system }] },
      generationConfig: { maxOutputTokens: maxTokens },
      contents: messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
    }),
    parse: (body) => {
      if (!providerRecord(body) || !Array.isArray(body['candidates'])) throw invalidGenerationResponse();
      const candidate: unknown = body['candidates'][0];
      if (!providerRecord(candidate) || !providerRecord(candidate['content']) || !Array.isArray(candidate['content']['parts'])) throw invalidGenerationResponse();
      return candidate['content']['parts'].map((part: unknown) => {
        if (!providerRecord(part)) throw invalidGenerationResponse();
        if (!Object.hasOwn(part, 'text')) return '';
        if (typeof part['text'] !== 'string') throw invalidGenerationResponse();
        return part['text'];
      }).join('').trim();
    },
  },
  "opencode-zen": {
    label: "OpenCode Zen",
    defaultModel: OPENCODE_ZEN_MODEL,
    endpoint: () => OPENCODE_ZEN_ENDPOINT,
    headers: (apiKey) => ({ authorization: `Bearer ${apiKey}`, "content-type": "application/json" }),
    body: anthropicBody,
    parse: anthropicText,
  },
};

export function isByokProvider(value: string): value is ByokProvider {
  return Object.hasOwn(PROVIDERS, value);
}

export function supportsByokModel(provider: ByokProvider, model?: string): boolean {
  if (provider !== "opencode-zen") return true;
  const name = model?.trim() || OPENCODE_ZEN_MODEL;
  return name === OPENCODE_ZEN_MODEL || name === OPENCODE_ZEN_DEEPSEEK_MODEL;
}

/** One retrieved item, ready to be put in front of a model. */
export interface CitedItem {
  corpusId: string;
  title: string;
  /** The text as the licence gate permitted it. */
  text: string;
  citationUrl: string;
  source: string;
  publishedAt?: string;
  redistribution: CorpusItem["redistribution"];
}

/**
 * The instruction for a corpus, derived from its regime.
 *
 * This is the whole point of the design. An open corpus can be summarised and
 * explained. A cite-only corpus can only be quoted, because a paraphrase of Crown
 * copyright is a derivative of it. A metadata-only corpus contributes no text at all,
 * so the model may only refer to it by title and link.
 */
export function corpusInstruction(redistribution: CorpusItem["redistribution"]): string {
  switch (redistribution) {
    case "open":
      return "This material is openly licensed. You may summarise, explain and analyse it. Cite the provision.";
    case "cite-only":
      return (
        "This material is Crown copyright and may only be quoted, not reproduced. " +
        "Quote it verbatim in quotation marks. Do not paraphrase, summarise, translate or otherwise transform it, " +
        "and do not combine separate passages into a paraphrase. " +
        "Attribute every quotation to its speaker and date, and give the citation link."
      );
    case "metadata-only":
      return (
        "Only the headline and the link for this item are available; its text may not be reproduced. " +
        "Refer to it by title and link. Do not infer or reconstruct its content."
      );
  }
}

/**
 * Build the context block: the retrieved material, grouped by corpus, each group
 * under its own instruction.
 */
export function buildContextBlock(items: CitedItem[]): string {
  if (items.length === 0) {
    return "No material was retrieved for this question. Say so, and suggest what would make it answerable.";
  }

  const byCorpus = new Map<string, CitedItem[]>();
  for (const item of items) {
    const list = byCorpus.get(item.corpusId);
    if (list) list.push(item);
    else byCorpus.set(item.corpusId, [item]);
  }

  const blocks: string[] = [];
  for (const [corpusId, corpusItems] of byCorpus) {
    const regime = corpusItems[0]!.redistribution;
    blocks.push(`## ${corpusId}\n${corpusInstruction(regime)}`);
    for (const item of corpusItems) {
      const when = item.publishedAt ? ` (${item.publishedAt.slice(0, 10)})` : "";
      blocks.push(
        [
          `### ${item.title}${when}`,
          `Source: ${item.source}`,
          `Link: ${item.citationUrl}`,
          regime === "metadata-only" ? "(title and link only)" : item.text,
        ]
          .filter((line) => line.length > 0)
          .join("\n"),
      );
    }
  }
  return blocks.join("\n\n");
}

export interface ByokChatResult {
  answer: string;
  provider: ByokProvider;
  model: string;
  cited: number;
}

/**
 * Call the caller's provider.
 *
 * The key is used here and nowhere else: it goes into the request headers and is
 * not returned, logged, or stored.
 */
export async function chatByok(options: {
  provider: ByokProvider;
  apiKey: string;
  model?: string;
  system: string;
  messages: { role: string; content: string }[];
  maxTokens?: number;
  signal?: AbortSignal;
  /** Runs within the provider exchange deadline; exceptions refuse the response. */
  validateAnswer?: (answer: string) => void;
}): Promise<ByokChatResult> {
  const provider = options.provider, apiKey = options.apiKey;
  const providerSpec = PROVIDERS[provider];
  const model = options.model?.trim() || providerSpec.defaultModel;

  if (!supportsByokModel(provider, model)) throw new Error(OPENCODE_ZEN_MODEL_ERROR);
  const spec = provider === 'opencode-zen' && model === OPENCODE_ZEN_DEEPSEEK_MODEL ? {
    ...providerSpec,
    endpoint: () => OPENCODE_ZEN_COMPLETIONS_ENDPOINT,
    body: PROVIDERS.openai.body,
    parse: PROVIDERS.openai.parse,
  } : providerSpec;
  const requestBody = spec.body({ system: options.system, messages: options.messages, model, maxTokens: options.maxTokens ?? 1200 });
  // providerJsonOnce discards parse causes by design, so branch-selected
  // constant codes are captured here, in our own closure, before the generic
  // throw. No caught cause, answer text, provider payload or key material is
  // retained in the captured value: it is only ever a closed-enum constant
  // assigned at the branches below.
  let capturedValidationCode: GenerationValidationCode | undefined;
  try {
    const answer = await providerJsonOnce({
      url: spec.endpoint(model), headers: spec.headers(apiKey), body: requestBody,
      timeoutMs: BYOK_LIMITS.timeoutMs, responseBytes: BYOK_LIMITS.responseBytes, signal: options.signal,
      parse(value) {
        let parsedAnswer: string;
        try {
          parsedAnswer = spec.parse(value);
        } catch (error) {
          capturedValidationCode = error instanceof GenerationValidationError && isGenerationValidationCode(error.validationCode)
            ? error.validationCode
            : 'provider-shape';
          throw new GenerationValidationError(capturedValidationCode);
        }
        if (typeof parsedAnswer !== 'string') {
          capturedValidationCode = 'provider-shape';
          throw new GenerationValidationError(capturedValidationCode);
        }
        if (!parsedAnswer.trim()) {
          capturedValidationCode = 'empty-answer';
          throw new GenerationValidationError(capturedValidationCode);
        }
        if (apiKey && parsedAnswer.includes(apiKey)) {
          // Key echo folds into the generic prohibited-content code. No
          // distinct key-echo signal is exposed, and the key is never copied.
          capturedValidationCode = 'prohibited-content';
          throw new GenerationValidationError(capturedValidationCode);
        }
        if (options.validateAnswer) {
          try {
            options.validateAnswer(parsedAnswer);
          } catch (error) {
            // The production callback is the citation validator, which throws
            // coded errors. Any other validation throw uses the generic
            // citation-invalid fallback; its cause is never retained.
            capturedValidationCode = error instanceof GenerationValidationError && isGenerationValidationCode(error.validationCode)
              ? error.validationCode
              : 'citation-invalid';
            throw new GenerationValidationError(capturedValidationCode);
          }
        }
        return parsedAnswer;
      },
    });
    return { answer, provider, model, cited: 0 };
  } catch (error) {
    if (error instanceof ProviderJsonError) throw new GenerationFailureError(provider, error, capturedValidationCode);
    throw error;
  }
}
