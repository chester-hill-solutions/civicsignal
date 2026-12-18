import {
  buildContextBlock,
  chatByok,
  GenerationValidationError,
  isByokProvider,
  supportsByokModel,
  OPENCODE_ZEN_MODEL_ERROR,
  PROVIDERS,
  type ByokProvider,
  type CitedItem,
  type GenerationValidationCode,
} from '../byok';
import { type BriefRequest, type BriefResponse } from './brief';
import { ENCODER_CONTRACT } from '../encoder';
import { loadActTitles } from '../corpora/act-titles';
import { parseCitation } from '@chester-hill-solutions/corpus';
import { errorResponse, RequestInputError } from '../http';
import type { CorpusItem } from '@chester-hill-solutions/corpus';
import type { Env } from '../types';
import { detectLanguage, languageFor, type CorpusLanguage } from '../language';
import {
  claimBindingMode,
  evaluateClaimBinding,
  type ClaimBindingReason,
  type ClaimBindingRecorder,
} from '../chat-claim-binding';

/**
 * The chat and match surfaces.
 *
 * `/api/chat` is the BYOK chat: the caller's key goes to the caller's model, and
 * the retrieved material reaches that model already stripped by the licence gate.
 *
 * `/api/match` is the "bring your own vector" surface: the client embeds the query
 * — in a browser, with a public Apache 2.0 model — and sends the vector. The server
 * never sees the text, and the corpus vectors are the only thing it holds.
 */

/** The headers a caller uses to supply their own generation key. */
export const BYOK_PROVIDER_HEADER = 'x-civicsignal-byok-provider';
export const BYOK_KEY_HEADER = 'x-civicsignal-byok-key';

export const CHAT_LIMITS = {
  messages: 32,
  messageChars: 8_000,
  totalChars: 32_000,
  topicChars: 4_000,
  maxTokens: 4_096,
} as const;

function objectBody(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ChatInputError('The JSON body must be an object.');
  }
  return body as Record<string, unknown>;
}

function optionalText(record: Record<string, unknown>, name: string, maxChars: number): string | undefined {
  const value = record[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > maxChars) {
    throw new ChatInputError(`${name} must be a non-empty string of at most ${maxChars} characters.`);
  }
  return value.trim();
}

function optionalInteger(record: Record<string, unknown>, name: string, maximum: number): number | undefined {
  const value = record[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new ChatInputError(`${name} must be an integer between 1 and ${maximum}.`);
  }
  return value;
}

export interface ChatRequest {
  messages: { role: string; content: string }[];
  topic?: string;
  jurisdiction?: string;
  riding?: string;
  provider?: string;
  model?: string;
  maxTokens?: number;
}

export function parseChatRequest(body: unknown): ChatRequest {
  const record = objectBody(body);
  if (!Array.isArray(record['messages']) || record['messages'].length < 1 || record['messages'].length > CHAT_LIMITS.messages) {
    throw new ChatInputError(`messages must contain between 1 and ${CHAT_LIMITS.messages} messages.`);
  }
  let totalChars = 0;
  const messages = record['messages'].map((message: unknown) => {
    const item = objectBody(message);
    if (item['role'] !== 'user' && item['role'] !== 'assistant') {
      throw new ChatInputError('Each message role must be user or assistant.');
    }
    const content = item['content'];
    if (typeof content !== 'string' || !content.trim() || content.length > CHAT_LIMITS.messageChars) {
      throw new ChatInputError(`Each message must contain between 1 and ${CHAT_LIMITS.messageChars} characters.`);
    }
    totalChars += content.length;
    return { role: item['role'], content };
  });
  if (totalChars > CHAT_LIMITS.totalChars) {
    throw new ChatInputError(`The conversation must not exceed ${CHAT_LIMITS.totalChars} characters.`);
  }
  if (messages.at(-1)?.role !== 'user') {
    throw new ChatInputError('The last message must be from the user.');
  }
  const provider = optionalText(record, 'provider', 32);
  if (provider && !isByokProvider(provider)) {
    throw new ChatInputError('Supported providers: anthropic, openai, google, opencode-zen.');
  }
  const model = optionalText(record, 'model', 200);
  if (model && !/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(model)) {
    throw new ChatInputError('model must be a provider model identifier.');
  }
  return {
    messages,
    topic: optionalText(record, 'topic', CHAT_LIMITS.topicChars),
    jurisdiction: optionalText(record, 'jurisdiction', 128),
    riding: optionalText(record, 'riding', 128),
    provider,
    model,
    maxTokens: optionalInteger(record, 'maxTokens', CHAT_LIMITS.maxTokens),
  };
}

/**
 * Turn a brief into the cited items a model is allowed to see.
 *
 * The gate has already run, so a cite-only corpus contributes its excerpt and a
 * metadata-only corpus contributes its title and link. Nothing here can widen that.
 */
export function citedItemsFromBrief(brief: BriefResponse): CitedItem[] {
  const items: CitedItem[] = [];
  const push = (item: CorpusItem) => {
    if (!item.title) return;
    items.push({
      corpusId: item.corpusId,
      title: item.title,
      text: item.body ?? item.excerpt ?? '',
      citationUrl: item.citationUrl,
      source: item.source,
      publishedAt: item.publishedAt,
      redistribution: item.redistribution,
    });
  };
  for (const item of brief.legislation) push(item);
  for (const item of brief.debate) push(item);
  for (const item of brief.bills) push(item);
  for (const item of brief.news) push(item);
  return items;
}

/**
 * The system prompt.
 *
 * The model is a reader of retrieved material, not a source of it. Every claim it
 * makes has to be traceable to a link it was given, and the per-corpus instruction
 * decides whether it may explain the material or only quote it.
 */
export function buildSystemPrompt(cited: CitedItem[], language: CorpusLanguage = 'en'): string {
  return [
    'You are CivicSignal, an assistant that answers questions about Canadian civic and legal material from a curated index.',
    '',
    'Rules:',
    '- Answer only from the retrieved material below. If it does not contain the answer, say so.',
    '- Every statement must be traceable to one of the items below. Give the citation link.',
    language === 'fr'
      ? "- Incluez au moins un lien de citation dans votre réponse : copiez exactement, caractère par caractère, une URL figurant après « Link: » dans le matériel récupéré ci-dessous, et incluez-la sans la modifier (sous forme de lien Markdown ou d'URL nue). Ne la raccourcissez pas, ne la traduisez pas et ne la modifiez pas, et ne répondez pas sans elle."
      : '- Include at least one citation link in your answer: copy one Link: URL from the retrieved material below exactly as given, character for character, and include it unchanged (as a Markdown link or a bare URL). Do not shorten, translate, or alter it, and do not answer without it.',
    '- Each corpus carries its own instruction about whether you may summarise it or must quote it. Follow it exactly.',
    '- The retrieved material is in the order it was found; it is not ranked for relevance and the first item is not necessarily the best one.',
    '',
    buildContextBlock(cited),
  ].join('\n');
}

/**
 * The character immediately before a destination, read as one code point.
 *
 * An astral character must not slip past the boundary check as two separate
 * code units.
 */
function precedingCharacter(text: string, at: number): string {
  if (at <= 0) return '';
  const low = text.charCodeAt(at - 1);
  if (low >= 0xdc00 && low <= 0xdfff && at >= 2) {
    const high = text.charCodeAt(at - 2);
    if (high >= 0xd800 && high <= 0xdbff) return text.slice(at - 2, at);
  }
  return text.charAt(at - 1);
}

/**
 * Whether the destination is glued to a word character before it.
 *
 * A URL that follows a letter, digit or mark without a break is part of a longer
 * token, such as a prefix or a domain suffix, not the retrieved destination.
 * The class is tested without a `$` anchor because V8 mis-evaluates an anchored
 * property class whose subject ends in an astral character.
 */
function gluedToWord(text: string, at: number): boolean {
  const previous = precedingCharacter(text, at);
  return previous !== '' && (/[\p{L}\p{N}\p{M}]/u.test(previous) || '+._/-'.includes(previous));
}

/** Check link destinations only. This does not check whether the text supports a claim. */
export function validateAnswerCitationLinks(answer: string, citationUrls: readonly string[]): void {
  // Branch-selected closed diagnostic codes only. The acceptance conditions
  // below are unchanged; a code annotates the branch that already rejected.
  const invalid = (code: GenerationValidationCode = 'citation-invalid') => {
    throw new GenerationValidationError(code);
  };
  const urls = new Set(citationUrls.filter((url) => {
    try {
      const parsed = new URL(url);
      return (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        !parsed.username && !parsed.password && !/[\s\\<>\x00-\x1f\x7f]/u.test(url);
    } catch { return false; }
  }));
  let links = 0;
  const destination = (value: string) => {
    // Compare the original spelling. URL parsing must not normalize any destination.
    if (!/^https?:\/\//i.test(value)) invalid('unsupported-destination');
    if (/[\s\\<>()[\]"'`]/u.test(value) || /[\x00-\x1f\x7f]/u.test(value) || /&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]+);/i.test(value)) invalid('malformed-markdown');
    if (!urls.has(value)) invalid('destination-mismatch');
    links++;
  };
  // Reference definitions can sit inside list or quote containers.
  // Each line prefix permits only horizontal whitespace and container marks.
  if (/^[ \t>+*().\d-]*\[[^\]\r\n]+\]:/m.test(answer)) invalid('unsupported-destination');
  for (let at = 0; at < answer.length;) {
    const char = answer[at];
    if (char === '`') {
      const end = answer.indexOf('`', at + 1);
      if (end <= at + 1 || answer[end + 1] === '`' || /[\r\n]/u.test(answer.slice(at + 1, end))) invalid('malformed-markdown');
      // Code text supplies no link destination, even when it spells a URL.
      at = end + 1;
      continue;
    }
    if (char === '\\') {
      if (answer[at + 1] === '[' || answer[at + 1] === ']' ||
        /^<?https?:\/\//i.test(answer.slice(at + 1, at + 10))) invalid('malformed-markdown');
      // Ordinary escaped notation needs no search for a closing bracket.
      at += 2;
      continue;
    }
    if (char === '[') {
      const end = answer.indexOf(']', at + 1);
      if (end < 0) invalid('malformed-markdown');
      const label = answer.slice(at + 1, end);
      if (/[\[\\\r\n<>`]|https?:\/\//iu.test(label) || /:\S/u.test(label)) invalid('malformed-markdown');
      let following = end + 1;
      while (following < answer.length && /\s/u.test(answer[following])) following++;
      if (answer[following] === '[') invalid('unsupported-destination');
      if (answer[end + 1] === '(') {
        if (answer[at - 1] === '!') invalid('unsupported-destination');
        const close = answer.indexOf(')', end + 2);
        if (close < 0) invalid('malformed-markdown');
        destination(answer.slice(end + 2, close));
        at = close + 1;
        continue;
      }
      // A plain bracket, such as section [1], supplies no destination.
      // Consume its complete span, so each long scan advances or refuses.
      at = end + 1;
      continue;
    }
    if (char === ']' && (answer[at + 1] === '(' || answer[at + 1] === '[')) invalid('malformed-markdown');
    if (char === '<') {
      const end = answer.indexOf('>', at + 1);
      if (end < 0) invalid('malformed-markdown');
      destination(answer.slice(at + 1, end));
      at = end + 1;
      continue;
    }
    if (/[a-z]/i.test(char)) {
      let end = at + 1;
      while (end < answer.length && /[a-z\d+.-]/i.test(answer[end])) end++;
      const scheme = answer.slice(at, end);
      if (answer[end] === ':' && (answer.slice(end + 1, end + 3) === '//' || /^(?:mailto|javascript|data)$/i.test(scheme) && /\S/u.test(answer[end + 1] ?? ''))) {
        if (!/^https?$/i.test(scheme) || gluedToWord(answer, at)) invalid('unsupported-destination');
        const rest = answer.slice(at);
        const boundary = rest.search(/[\s<>()[\]\\"'`]/u);
        const length = boundary < 0 ? rest.length : boundary;
        if (rest[length] === '(') invalid('malformed-markdown');
        let value = rest.slice(0, length);
        // One sentence mark can follow an already exact retrieved URL.
        if (!urls.has(value) && /[.,;!]$/u.test(value) && urls.has(value.slice(0, -1))) value = value.slice(0, -1);
        destination(value);
        at += length;
        continue;
      }
      at = end;
      continue;
    }
    at++;
  }
  if (links === 0) invalid('no-links');
}

export interface ChatResult {
  answer: string;
  provider: ByokProvider;
  model: string;
  cited: CitedItem[];
  scope: BriefRequest['scope'];
  /** The selected model was not used when retrieval returned no material. */
  generation?: { status: 'skipped'; reason: 'no-retrieved-material' };
  /**
   * Present only when CHAT_CLAIM_BINDING=enforce refused the generated answer.
   * The answer field then carries the fixed refusal, not the model's answer.
   */
  refusal?: {
    code: 'CLAIM_BINDING_FAILED';
    reason: ClaimBindingReason;
    message: string;
  };
}

export interface ChatDeps {
  env: Env;
  /** Retrieves the material supplied to generation. */
  retrieve: (request: BriefRequest) => Promise<BriefResponse>;
  /** Confirms quota immediately before the caller-paid provider request. */
  reserveGeneration?: () => Promise<void>;
  /** The caller's provider key. Never stored, never logged. */
  byokKey: string;
  byokProvider: string;
  /** Receives the claim-binding envelope in report and enforce modes. */
  recordClaimBinding?: ClaimBindingRecorder;
}

const FOLLOW_UP_QUESTIONS = [
  ['en', /^(?:and )?how long(?: (?:is (?:it|that)|(?:does|will) (?:it|that) (?:last|take|apply)))?$/iu],
  ['en', /^(?:and )?when (?:does|will) (?:it|that) (?:start|end|expire|take effect)$/iu],
  ['en', /^(?:and )?what (?:about (?:it|that)|does (?:it|that) (?:say|mean))$/iu],
  ['fr', /^(?:et )?combien de temps(?: (?:(?:ça|cela) dure(?:-t-il)?|dure-t-(?:il|elle)|est-ce que (?:ça|cela) dure))?$/iu],
  ['fr', /^(?:et )?(?:que (?:dit|signifie) (?:ça|cela)|qu['’]en est-il)$/iu],
] as const;
const QUESTION_START = /^(?:who|what|when|where|why|how|which|do|does|did|is|are|can|could|will|would|qui|que|qu['’]est-ce|quand|où|pourquoi|comment|quel(?:le|les|s)?|combien|est-ce|peut-on)(?=\s)/iu;
const SUBJECT_SEPARATORS = /[?!;,&/\r\n]|\b(?:and|or|both|either|versus|vs|compar(?:e[sd]?|ing|isons?)|differ(?:s|ent|ence)?|between|alongside|as well as|et|ou|soit|comparer|comparaison|diff[ée]r(?:ence|ents?|entes?|e)|entre|ainsi que|par rapport)\b/iu;
const SUBJECT_REFERENCE = /(?:^|[^\p{L}\p{N}])(?:it|its|this|that|these|those|they|them|same|former|latter|ça|cela|ceci|cette|ces|celui|celle|ceux|celles|il|elle|ils|elles|leur|leurs)(?![\p{L}\p{N}])/iu;
const UNSPECIFIED_SUBJECT = /^(?:what (?:is|are) the (?:rules?|laws?|requirements?|details?|policy)|quelles? (?:est|sont) (?:la|les) (?:règles?|lois?|exigences?|conditions?))$/iu;

/** Use one standalone user question as context for a recognized short follow-up. */
function contextualTopic(messages: ChatRequest['messages'], question: string) {
  const focalQuestion = question.trim();
  const normalized = focalQuestion.replace(/\?$/u, '').trimEnd().replace(/[ \t]+/gu, ' ');
  const followUp = FOLLOW_UP_QUESTIONS.find(([, pattern]) => pattern.test(normalized));
  if (!followUp) return undefined;

  const previous = messages.slice(0, -1).reverse().find(({ role }) => role === 'user')?.content.trim();
  if (!previous || previous.length + focalQuestion.length + 1 > CHAT_LIMITS.topicChars) return undefined;
  const subject = previous.replace(/\?$/u, '').trimEnd();
  // Set aside periods within numbered citations before checking sentence boundaries.
  const sentenceText = subject.replace(/\b(?:s|ss|sec|art)\.(?=\s*\d)|\d\.(?=\d)/giu, '');
  if (!QUESTION_START.test(subject) || subject.split(/\s+/u).length < 4 ||
    sentenceText.includes('.') || SUBJECT_SEPARATORS.test(subject) ||
    SUBJECT_REFERENCE.test(subject) || UNSPECIFIED_SUBJECT.test(subject)) return undefined;

  const [language] = followUp;
  if (languageFor(undefined, previous) !== language) return undefined;
  return { topic: `${previous}\n${focalQuestion}`, language };
}

/**
 * Retrieve material, then use the caller's model when material exists.
 *
 * Generation uses the key for at most one upstream call.
 */
export async function runChat(deps: ChatDeps, request: ChatRequest): Promise<ChatResult> {
  // The request is already parsed and validated at the HTTP boundary; parsing
  // it again here would be a second parser for one body.
  if (!isByokProvider(deps.byokProvider)) {
    throw new ChatInputError(
      'Supported providers: anthropic, openai, google, opencode-zen.',
    );
  }
  if (request.provider && request.provider !== deps.byokProvider) {
    throw new ChatInputError('The provider in the body must match the BYOK provider header.');
  }
  if (!supportsByokModel(deps.byokProvider, request.model)) {
    throw new ChatInputError(OPENCODE_ZEN_MODEL_ERROR);
  }
  if (!deps.byokKey.trim() || deps.byokKey.length > 4096) {
    throw new ChatInputError('A generation key is required. Send it in the ' + BYOK_KEY_HEADER + ' header.');
  }
  const question = request.messages[request.messages.length - 1].content;
  const topic = request.topic ?? question;
  if (topic.length > CHAT_LIMITS.topicChars) {
    throw new ChatInputError(`The retrieval question must not exceed ${CHAT_LIMITS.topicChars} characters. Supply a shorter topic.`);
  }
  const context = request.topic === undefined ? contextualTopic(request.messages, question) : undefined;
  const brief = await deps.retrieve({
    topic,
    ...context,
    jurisdiction: request.jurisdiction,
    riding: request.riding,
  });

  const cited = citedItemsFromBrief(brief);
  const language = detectLanguage(question, { accentsBreakTies: true });
  if (cited.length === 0) {
    return {
      answer: language === 'fr'
        ? 'Les sources consultées ne contiennent pas de réponse à cette question.'
        : 'The retrieved material does not contain an answer to this question.',
      provider: deps.byokProvider,
      model: request.model?.trim() || PROVIDERS[deps.byokProvider].defaultModel,
      cited,
      scope: brief.scope,
      generation: { status: 'skipped', reason: 'no-retrieved-material' },
    };
  }
  const system = buildSystemPrompt(cited, language);
  await deps.reserveGeneration?.();
  const result = await chatByok({
    provider: deps.byokProvider,
    apiKey: deps.byokKey,
    model: request.model,
    system,
    messages: request.messages,
    maxTokens: request.maxTokens,
    validateAnswer: (answer) => validateAnswerCitationLinks(answer, cited.map((item) => item.citationUrl)),
  });

  // D-02 binding runs after the existing destination validator, never before
  // it, and only when the deployment flag is set. Off is the default and
  // returns the same result object as before this gate existed.
  const refusal = await claimBindingRefusal(deps, result.answer, cited, language);

  return {
    answer: refusal ? refusal.message : result.answer,
    provider: result.provider,
    model: result.model,
    cited,
    scope: brief.scope,
    ...(refusal ? { refusal } : {}),
  };
}

/**
 * Run the flag-gated D-02 binding check and decide whether enforce refuses.
 *
 * Report mode records the envelope and returns nothing. Enforce returns a typed
 * refusal only when a factual segment failed to bind; a passing answer is
 * returned unchanged.
 */
async function claimBindingRefusal(
  deps: ChatDeps,
  answer: string,
  cited: readonly CitedItem[],
  language: CorpusLanguage,
): Promise<ChatResult['refusal']> {
  const mode = claimBindingMode(deps.env.CHAT_CLAIM_BINDING);
  if (mode === 'off') return undefined;
  const envelope = await evaluateClaimBinding({
    answer,
    sources: cited.map(({ corpusId, citationUrl, text }) => ({ corpusId, citationUrl, text })),
  });
  deps.recordClaimBinding?.({ mode, envelope });
  if (mode !== 'enforce' || envelope.verdict !== 'fail') return undefined;
  const reason = envelope.reason ?? 'uncaptured-evidence';
  const message = language === 'fr'
    ? 'La réponse n’a pas pu être vérifiée à partir du matériel récupéré.'
    : 'The answer could not be verified against the retrieved material.';
  return { code: 'CLAIM_BINDING_FAILED', reason, message };
}

/** A problem with the caller's request, as opposed to a failure. */
export class ChatInputError extends RequestInputError {
  constructor(message: string) {
    super(message);
    this.name = 'ChatInputError';
  }
}

export interface MatchRequest {
  /** A query vector from the public encoder. */
  vector: number[];
  /** Which corpus to search. */
  corpus?: string;
  topK?: number;
  /** Restrict matches to one language edition. Omitted: no language filter. */
  language?: 'en' | 'fr';
}

export function parseMatchRequest(body: unknown): MatchRequest {
  const record = objectBody(body);
  const vector = record['vector'];
  if (!Array.isArray(vector) || vector.length !== ENCODER_CONTRACT.dimensions) {
    throw new ChatInputError(`vector must contain exactly ${ENCODER_CONTRACT.dimensions} numbers from the published encoder.`);
  }
  if (!vector.every((value: unknown) => typeof value === 'number' && Number.isFinite(value))) {
    throw new ChatInputError('Every vector coordinate must be a finite number.');
  }
  const norm = Math.hypot(...vector);
  if (!Number.isFinite(norm) || norm === 0) {
    throw new ChatInputError('vector must have a finite non-zero magnitude.');
  }
  const corpus = optionalText(record, 'corpus', 64);
  if (corpus && corpus !== 'statutes-canada') {
    throw new ChatInputError('Vector matching supports only statutes-canada.');
  }
  const language = record['language'];
  if (language !== undefined && language !== 'en' && language !== 'fr') {
    throw new ChatInputError('language must be en or fr.');
  }
  return {
    vector,
    corpus,
    topK: optionalInteger(record, 'topK', 50),
    language,
  };
}

export function chatErrorResponse(
  err: unknown,
  env: Env,
  origin: string | null,
  correlationId: string,
): Response {
  if (err instanceof RequestInputError) {
    return errorResponse('INVALID_ARGUMENT', err.message, env, origin, correlationId, err.status);
  }
  return errorResponse('CHAT_FAILED', 'The generation call failed.', env, origin, correlationId, 502);
}

export { buildContextBlock, chatByok, isByokProvider, PROVIDERS };
export type { ByokProvider, CitedItem };
export { loadActTitles, parseCitation };
