/**
 * D-02 runtime claim binding.
 *
 * Deterministic citation binding for chat answers: every factual segment must
 * cite a retrieved item and carry an exact quoted span of at least
 * MIN_EXCERPT_CHARS from that same item. This is V1 binding, not V2 support:
 * a true quote with a false inference still binds. The independent reviewer
 * remains the only source of a "supported" verdict.
 *
 * The contract is docs/D-02-RUNTIME-EVIDENCE-CONTRACT.md (proposal, issue #4)
 * and the Q5 measurement in
 * docs/decisions/2026-12-07-D-02-capture-plan.md: MIN 40, 256 units,
 * 16 excerpts per unit, 8 KiB per excerpt, 256 KiB answer, 16 MiB context,
 * 2 MiB per item and the measured 464.9 ms cap-worst p95 budget.
 *
 * The envelope never carries answer text, prompt text, or retrieved bodies:
 * only offsets, lengths, hashes, URLs already supplied to generation, and
 * closed-enum verdicts and reasons.
 */

const KiB = 1024;

/** Measured caps. See the Q5 slice in the capture plan for the derivation. */
export const CLAIM_BINDING_LIMITS = {
  /** Maximum answer length; the BYOK response cap is also 256 KiB. */
  answerChars: 256 * KiB,
  /** Maximum retrieved text for one item. */
  itemChars: 2 * 1024 * KiB,
  /** Maximum number of retrieved items considered. */
  items: 100,
  /** Maximum retrieved text across all items. */
  contextChars: 16 * 1024 * KiB,
  /** Maximum segmented units in one answer. */
  units: 256,
  /** Maximum quoted spans extracted from one unit. */
  excerptsPerUnit: 16,
  /** Maximum length of one quoted excerpt. */
  excerptChars: 8 * KiB,
  /** Q5 decision: 24 admits short-quote laundering, 60 refuses supported quotes. */
  minExcerptChars: 40,
  /** Deterministic work cap: 4,096 searches of a 2 MiB item (the measured worst case). */
  charsSearched: 8 * 1024 * 1024 * KiB,
  /** Measured cap-worst p95; checked at unit boundaries. */
  latencyMs: 464.9,
} as const;

export const CLAIM_BINDING_MODES = ['off', 'report', 'enforce'] as const;
export type ClaimBindingMode = (typeof CLAIM_BINDING_MODES)[number];

/** Read the deployment flag. Anything unrecognised is the safe default: off. */
export function claimBindingMode(value: unknown): ClaimBindingMode {
  return typeof value === 'string' && (CLAIM_BINDING_MODES as readonly string[]).includes(value)
    ? (value as ClaimBindingMode)
    : 'off';
}

export const CLAIM_BINDING_REASONS = [
  'answer-too-long',
  'too-many-items',
  'item-too-long',
  'context-too-long',
  'too-many-units',
  'latency-budget-exceeded',
  'work-budget-exceeded',
  'missing-claim-citation',
  'unretrieved-link',
  'ambiguous-citation',
  'missing-claim-evidence',
  'excerpt-too-short',
  'cross-source-excerpt',
  'uncaptured-evidence',
] as const;
export type ClaimBindingReason = (typeof CLAIM_BINDING_REASONS)[number];

/** The already-gated retrieved material a claim may bind to. */
export interface ClaimBindingSource {
  corpusId: string;
  citationUrl: string;
  /** Text as the licence gate permitted it. */
  text: string;
}

export interface ClaimBindingEvidence {
  /** Position in the caller's source array; disambiguates a shared URL. */
  retrievedIndex: number;
  corpusId: string;
  sourceUrl: string;
  /** UTF-16 offset of the excerpt in the retrieved text. */
  sourceOffset: number;
  /** UTF-16 offset of the excerpt in the answer. */
  answerOffset: number;
  excerptChars: number;
  excerptSha256: string;
  sourceTextSha256: string;
}

export interface ClaimBindingSegment {
  /** 1-based position in the segmented answer. */
  index: number;
  kind: 'fact' | 'non-factual';
  /** UTF-16 offsets into the answer; segments are contiguous and ordered. */
  start: number;
  end: number;
  textSha256: string;
  verdict: 'bound' | 'unbound' | 'non-factual';
  reason?: ClaimBindingReason;
  reasons: ClaimBindingReason[];
  /** Citation URLs carried by this segment or its attached citation span. */
  citations: string[];
  evidence: ClaimBindingEvidence[];
}

export interface ClaimBindingEnvelope {
  contract: 'd02-claim-binding/1';
  verdict: 'pass' | 'fail';
  reason?: ClaimBindingReason;
  reasons: ClaimBindingReason[];
  /** Inferred from the segments: any factual segment makes this an answer. */
  outcome: 'answer' | 'refusal';
  answerChars: number;
  answerSha256: string;
  contextChars: number;
  sources: number;
  units: number;
  factUnits: number;
  boundUnits: number;
  evidence: number;
  minExcerptChars: number;
  segments: ClaimBindingSegment[];
}

export interface ClaimBindingEvent {
  mode: Exclude<ClaimBindingMode, 'off'>;
  envelope: ClaimBindingEnvelope;
}

export type ClaimBindingRecorder = (event: ClaimBindingEvent) => void;

/**
 * Report-mode telemetry: a bounded summary with hashes and offsets only, never
 * answer or retrieved text. The full envelope stays with the caller; every
 * failing segment is included so a refusal rate can be computed from logs.
 */
export function claimBindingTelemetry({ mode, envelope }: ClaimBindingEvent): Record<string, unknown> {
  return {
    event: 'chat_claim_binding',
    mode,
    verdict: envelope.verdict,
    reason: envelope.reason,
    reasons: envelope.reasons,
    outcome: envelope.outcome,
    answerChars: envelope.answerChars,
    answerSha256: envelope.answerSha256,
    contextChars: envelope.contextChars,
    sources: envelope.sources,
    units: envelope.units,
    factUnits: envelope.factUnits,
    boundUnits: envelope.boundUnits,
    evidence: envelope.evidence,
    unbound: envelope.segments
      .filter((segment) => segment.verdict === 'unbound')
      .map(({ index, reason, reasons, citations }) => ({ index, reason, reasons, citations })),
  };
}

/** One answer unit: an exact slice of the answer, so units concatenate to it. */
export interface AnswerUnit {
  text: string;
  /** UTF-16 offset in the answer. */
  offset: number;
  kind: 'fact' | 'non-factual';
}

const BLANK = /^\s*$/u;
const HEADING = /^ {0,3}#{1,6}(?:\s|$)/u;
const RULE = /^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/u;
const LIST_ITEM = /^ {0,3}(?:[-+*]|\d{1,9}[.)])\s+/u;
const BLOCKQUOTE = /^ {0,3}>/u;
const SENTENCE_MARK = /[.!?…]/u;
const CLOSERS = '"\')]}’”»';
const ABBREVIATIONS = new Set([
  's', 'ss', 'sec', 'art', 'no', 'nos', 'vs', 'cf', 'al', 'm', 'mme', 'mlle',
  'st', 'dr', 'mr', 'mrs', 'ms', 'prof', 'p', 'pp', 'para', 'r', 'c', 'l', 'ed',
]);
const FIXED_REFUSALS = new Set([
  'The retrieved material does not contain an answer to this question.',
  'Les sources consultées ne contiennent pas de réponse à cette question.',
]);
const REFUSAL_PATTERNS = [
  /^(?:i (?:cannot|can't|can not|am unable to|do not have|don't have)|i could not find|no information|there is no|the retrieved material does not)/iu,
  /^(?:je ne peux pas|je ne suis pas en mesure|je n'ai pas|je n’ai pas|aucune information|il n'y a pas|il n’y a pas|les sources consultées ne)/iu,
];
const CITATION_LABELS = new Set([
  'source', 'sources', 'link', 'links', 'url', 'reference', 'references', 'ref',
  'see', 'see also', 'cf', 'voir', 'réf', 'référence', 'références', 'lien',
  'liens', 'selon', 'source officielle',
]);

/**
 * Segment an answer into ordered, contiguous, non-overlapping units covering
 * it exactly once. Headings, rules, blank lines, citation-only lines, fixed
 * refusals and questions are non-factual; list items and blockquote lines stay
 * single units; other prose is split into sentences.
 */
export function segmentAnswer(answer: string): AnswerUnit[] {
  const units: AnswerUnit[] = [];
  let start = 0;
  while (start < answer.length) {
    const newline = answer.indexOf('\n', start);
    const end = newline < 0 ? answer.length : newline + 1;
    segmentLine(answer, start, end, units);
    start = end;
  }
  return units;
}

function segmentLine(answer: string, start: number, end: number, units: AnswerUnit[]): void {
  const line = answer.slice(start, end);
  const body = line.endsWith('\n') ? line.slice(0, -1) : line;
  if (BLANK.test(body) || HEADING.test(body) || RULE.test(body)) {
    units.push({ text: line, offset: start, kind: 'non-factual' });
    return;
  }
  if (BLOCKQUOTE.test(body) || LIST_ITEM.test(body)) {
    units.push({ text: line, offset: start, kind: unitKind(body) });
    return;
  }
  for (const span of sentenceSpans(line)) {
    units.push({ text: span.text, offset: start + span.offset, kind: unitKind(span.text) });
  }
}

interface Span { text: string; offset: number; }

function sentenceSpans(line: string): Span[] {
  const spans: Span[] = [];
  let start = 0;
  for (let at = 0; at < line.length; at++) {
    if (!SENTENCE_MARK.test(line.charAt(at))) continue;
    let end = at + 1;
    while (end < line.length && (SENTENCE_MARK.test(line.charAt(end)) || CLOSERS.includes(line.charAt(end)))) end++;
    if (!sentenceBoundary(line, at, end)) {
      at = end - 1;
      continue;
    }
    while (end < line.length && /\s/u.test(line.charAt(end))) end++;
    spans.push({ text: line.slice(start, end), offset: start });
    start = end;
    at = end - 1;
  }
  if (start < line.length) spans.push({ text: line.slice(start), offset: start });
  return spans;
}

function sentenceBoundary(line: string, at: number, end: number): boolean {
  if (end < line.length && !/\s/u.test(line.charAt(end))) return false;
  if (line.charAt(at) !== '.') return true;
  const before = line.slice(0, at);
  if (/\d$/u.test(before) && /\d/u.test(line.charAt(end))) return false;
  const word = /(?:^|[\s([{-–—])([\p{L}]{1,4})$/u.exec(before);
  const token = word?.[1] ?? '';
  if (token && (token.length === 1 || ABBREVIATIONS.has(token.toLowerCase()))) return false;
  return true;
}

function unitKind(text: string): 'fact' | 'non-factual' {
  if (/\?\s*$/u.test(text)) return 'non-factual';
  if (isCitationOnly(text)) return 'non-factual';
  if (isFixedRefusal(text)) return 'non-factual';
  return 'fact';
}

function isCitationOnly(text: string): boolean {
  const stripped = text
    .replace(/\[([^\]]*)\]\((?:https?:\/\/[^)\s]+)\)/giu, '')
    .replace(/https?:\/\/[^\s<>"'`]+/giu, '')
    .replace(/<[^>]*>/gu, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
  return stripped === '' || CITATION_LABELS.has(stripped);
}

function isFixedRefusal(text: string): boolean {
  const trimmed = text.trim();
  if (FIXED_REFUSALS.has(trimmed)) return true;
  if (extractLinks(trimmed).length > 0 || extractQuotedSpans(trimmed).length > 0) return false;
  return REFUSAL_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export interface QuotedSpan {
  text: string;
  /** UTF-16 offset of the excerpt in the unit. */
  offset: number;
  source: 'straight' | 'curly' | 'guillemet' | 'blockquote';
}

const QUOTE_PAIRS = [
  ['"', '"', 'straight'],
  ['“', '”', 'curly'],
  ['«', '»', 'guillemet'],
] as const;

/**
 * Extract quoted spans: straight double quotes, curly double quotes, French
 * guillemets and Markdown blockquote content. No normalization and no case
 * folding; only the outer whitespace of a span is trimmed. Spans longer than
 * the excerpt cap are not extracted, matching the measured harness.
 */
export function extractQuotedSpans(unit: string): QuotedSpan[] {
  const spans: QuotedSpan[] = [];
  const add = (rawStart: number, rawEnd: number, source: QuotedSpan['source']) => {
    const raw = unit.slice(rawStart, rawEnd);
    const text = raw.trim();
    if (text.length === 0 || text.length > CLAIM_BINDING_LIMITS.excerptChars) return;
    spans.push({ text, offset: rawStart + (raw.length - raw.trimStart().length), source });
  };
  for (const [open, close, source] of QUOTE_PAIRS) {
    let at = 0;
    while (at < unit.length) {
      const start = unit.indexOf(open, at);
      if (start < 0) break;
      const end = unit.indexOf(close, start + 1);
      if (end < 0) break;
      add(start + 1, end, source);
      at = end + 1;
    }
  }
  for (const match of unit.matchAll(/(?:^|\n)((?: {0,3}>[ \t]?)+)/gu)) {
    const start = match.index + match[0].length;
    const end = unit.indexOf('\n', start);
    add(start, end < 0 ? unit.length : end, 'blockquote');
  }
  const seen = new Set<string>();
  return spans.filter((span) => {
    const key = `${span.offset}:${span.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, CLAIM_BINDING_LIMITS.excerptsPerUnit);
}

export interface ExtractedLink {
  url: string;
  offset: number;
}

/** Extract Markdown destinations, autolinks and bare HTTP(S) URLs. */
export function extractLinks(text: string): ExtractedLink[] {
  const code = codeMask(text);
  const links: ExtractedLink[] = [];
  for (let at = text.indexOf(']('); at >= 0; at = text.indexOf('](', at + 2)) {
    if (code[at] === 1) continue;
    const start = at + 2;
    const end = text.indexOf(')', start);
    if (end < 0) break;
    const raw = text.slice(start, end);
    const trimmed = raw.trim();
    if (/^https?:\/\//iu.test(trimmed)) links.push({ url: trimmed, offset: start + (raw.length - raw.trimStart().length) });
  }
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]+/giu)) {
    const offset = match.index;
    if (code[offset] === 1) continue;
    let url = match[0];
    while (/[.,;:!?]$/u.test(url)) url = url.slice(0, -1);
    while (url.endsWith(')') && count(url, ')') > count(url, '(')) url = url.slice(0, -1);
    while (url.endsWith(']') && count(url, ']') > count(url, '[')) url = url.slice(0, -1);
    if (url.length > 'https://'.length) links.push({ url, offset });
  }
  const seen = new Set<string>();
  return links.filter((link) => {
    const key = `${link.offset}:${link.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function count(text: string, char: string): number {
  let total = 0;
  for (const value of text) if (value === char) total++;
  return total;
}

/** Mark every UTF-16 position inside a backtick code span. */
function codeMask(text: string): Uint8Array {
  const mask = new Uint8Array(text.length);
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf('`', at);
    if (open < 0) break;
    const close = text.indexOf('`', open + 1);
    if (close < 0) break;
    mask.fill(1, open, close + 1);
    at = close + 1;
  }
  return mask;
}

interface IndexedSource { source: ClaimBindingSource; index: number; }
interface RawEvidence { indexed: IndexedSource; excerpt: string; answerOffset: number; sourceOffset: number; }
interface Budget { started: number; charsSearched: number; }
interface UnitResult {
  text: string;
  claim: Omit<ClaimBindingSegment, 'textSha256' | 'evidence'>;
  evidence: RawEvidence[];
}

const REASON_PRECEDENCE: readonly ClaimBindingReason[] = [
  'answer-too-long', 'too-many-items', 'item-too-long', 'context-too-long', 'too-many-units',
  'latency-budget-exceeded', 'work-budget-exceeded', 'missing-claim-citation', 'unretrieved-link',
  'ambiguous-citation', 'missing-claim-evidence', 'excerpt-too-short', 'cross-source-excerpt',
  'uncaptured-evidence',
];

function primaryReason(reasons: readonly ClaimBindingReason[]): ClaimBindingReason {
  for (const reason of REASON_PRECEDENCE) if (reasons.includes(reason)) return reason;
  return reasons[0] ?? 'uncaptured-evidence';
}

function uniqueReasons(reasons: readonly ClaimBindingReason[]): ClaimBindingReason[] {
  return [...new Set(reasons)];
}

function capReason(answerChars: number, sources: readonly ClaimBindingSource[], contextChars: number): ClaimBindingReason | undefined {
  if (answerChars > CLAIM_BINDING_LIMITS.answerChars) return 'answer-too-long';
  if (sources.length > CLAIM_BINDING_LIMITS.items) return 'too-many-items';
  if (sources.some((source) => source.text.length > CLAIM_BINDING_LIMITS.itemChars)) return 'item-too-long';
  if (contextChars > CLAIM_BINDING_LIMITS.contextChars) return 'context-too-long';
  return undefined;
}

function checkBudget(budget: Budget, now: () => number): ClaimBindingReason | undefined {
  if (budget.charsSearched > CLAIM_BINDING_LIMITS.charsSearched) return 'work-budget-exceeded';
  if (now() - budget.started > CLAIM_BINDING_LIMITS.latencyMs) return 'latency-budget-exceeded';
  return undefined;
}

function findExcerpt(text: string, excerpt: string, budget: Budget): number {
  budget.charsSearched += text.length;
  return text.indexOf(excerpt);
}

function firstContaining(sources: readonly IndexedSource[], excerpt: string, budget: Budget) {
  for (const indexed of sources) {
    // Stop inside a unit too: one unit may search 16 excerpts against 100 items.
    if (budget.charsSearched > CLAIM_BINDING_LIMITS.charsSearched) return undefined;
    const offset = findExcerpt(indexed.source.text, excerpt, budget);
    if (offset >= 0) return { indexed, offset };
  }
  return undefined;
}

/** Links in the unit plus an immediately following citation-only span. */
function attachedLinks(units: readonly AnswerUnit[], position: number): string[] {
  const next = units[position + 1];
  if (!next || next.kind !== 'non-factual' || !isCitationOnly(next.text)) return [];
  return extractLinks(next.text).map((link) => link.url);
}

interface BindingContext {
  indexed: readonly IndexedSource[];
  byUrl: ReadonlyMap<string, IndexedSource[]>;
  budget: Budget;
}

function evaluateUnit(
  position: number,
  unit: AnswerUnit,
  attached: readonly string[],
  context: BindingContext,
): UnitResult {
  const { indexed, byUrl, budget } = context;
  const base = { index: position, kind: unit.kind, start: unit.offset, end: unit.offset + unit.text.length };
  if (unit.kind === 'non-factual') {
    return { text: unit.text, claim: { ...base, verdict: 'non-factual', reasons: [], citations: [] }, evidence: [] };
  }
  const links = [...new Set([...extractLinks(unit.text).map((link) => link.url), ...attached])];
  const cited: IndexedSource[] = [];
  const reasons: ClaimBindingReason[] = [];
  let unretrieved = false;
  let ambiguous = false;
  for (const url of links) {
    const matches = byUrl.get(url) ?? [];
    if (matches.length === 0) unretrieved = true;
    else if (matches.length > 1) ambiguous = true;
    else {
      const match = matches[0];
      if (match) cited.push(match);
    }
  }
  if (links.length === 0) reasons.push('missing-claim-citation');
  if (unretrieved) reasons.push('unretrieved-link');
  if (ambiguous) reasons.push('ambiguous-citation');
  const quotes = extractQuotedSpans(unit.text);
  const bound = bindQuotes(quotes, cited, indexed, budget);
  if (bound.evidence.length === 0) {
    if (quotes.length === 0) reasons.push('missing-claim-evidence');
    else if (bound.reasons.length > 0) reasons.push(primaryReason(bound.reasons));
    else if (cited.length > 0) reasons.push('uncaptured-evidence');
  }
  const unique = uniqueReasons(reasons);
  return {
    text: unit.text,
    claim: {
      ...base,
      verdict: unique.length === 0 && bound.evidence.length > 0 ? 'bound' : 'unbound',
      ...(unique.length > 0 ? { reason: primaryReason(unique) } : {}),
      reasons: unique,
      citations: links.slice(0, CLAIM_BINDING_LIMITS.excerptsPerUnit),
    },
    evidence: bound.evidence,
  };
}

function bindQuotes(
  quotes: readonly QuotedSpan[],
  cited: readonly IndexedSource[],
  indexed: readonly IndexedSource[],
  budget: Budget,
): { evidence: RawEvidence[]; reasons: ClaimBindingReason[] } {
  const evidence: RawEvidence[] = [];
  const reasons: ClaimBindingReason[] = [];
  if (cited.length === 0) return { evidence, reasons };
  for (const quote of quotes) {
    if (quote.text.length < CLAIM_BINDING_LIMITS.minExcerptChars) {
      reasons.push('excerpt-too-short');
      continue;
    }
    const hit = firstContaining(cited, quote.text, budget);
    if (hit) {
      evidence.push({ indexed: hit.indexed, excerpt: quote.text, answerOffset: quote.offset, sourceOffset: hit.offset });
      continue;
    }
    const elsewhere = firstContaining(indexed.filter((entry) => !cited.includes(entry)), quote.text, budget);
    reasons.push(elsewhere ? 'cross-source-excerpt' : 'uncaptured-evidence');
  }
  return { evidence, reasons };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function cachedHash(cache: Map<string, Promise<string>>, key: string, text: string): Promise<string> {
  const existing = cache.get(key);
  if (existing) return existing;
  const hash = sha256Hex(text);
  cache.set(key, hash);
  return hash;
}

async function finalizeSegments(results: readonly UnitResult[]): Promise<ClaimBindingSegment[]> {
  const excerptHashes = new Map<string, Promise<string>>();
  const sourceHashes = new Map<string, Promise<string>>();
  return Promise.all(results.map(async ({ text, claim, evidence }) => ({
    ...claim,
    textSha256: await sha256Hex(text),
    evidence: await Promise.all(evidence.map(async (raw) => ({
      retrievedIndex: raw.indexed.index,
      corpusId: raw.indexed.source.corpusId,
      sourceUrl: raw.indexed.source.citationUrl,
      sourceOffset: raw.sourceOffset,
      answerOffset: raw.answerOffset,
      excerptChars: raw.excerpt.length,
      excerptSha256: await cachedHash(excerptHashes, raw.excerpt, raw.excerpt),
      sourceTextSha256: await cachedHash(sourceHashes, String(raw.indexed.index), raw.indexed.source.text),
    }))),
  })));
}

/**
 * Evaluate one answer against the retrieved material and return the evidence
 * envelope. This never throws on a contract violation: the caller decides
 * whether the verdict refuses the response.
 */
export async function evaluateClaimBinding(input: {
  answer: string;
  sources: readonly ClaimBindingSource[];
  now?: () => number;
}): Promise<ClaimBindingEnvelope> {
  const now = input.now ?? Date.now;
  const budget: Budget = { started: now(), charsSearched: 0 };
  const contextChars = input.sources.reduce((total, source) => total + source.text.length, 0);
  const indexed = input.sources.map((source, index) => ({ source, index }));
  const byUrl = new Map<string, IndexedSource[]>();
  for (const entry of indexed) {
    const list = byUrl.get(entry.source.citationUrl);
    if (list) list.push(entry);
    else byUrl.set(entry.source.citationUrl, [entry]);
  }
  const results: UnitResult[] = [];
  const reasons: ClaimBindingReason[] = [];
  const cap = capReason(input.answer.length, input.sources, contextChars);
  if (cap) reasons.push(cap);
  else {
    const units = segmentAnswer(input.answer);
    if (units.length > CLAIM_BINDING_LIMITS.units) reasons.push('too-many-units');
    else {
      for (const [position, unit] of units.entries()) {
        const exceeded = checkBudget(budget, now);
        if (exceeded) {
          reasons.push(exceeded);
          break;
        }
        results.push(evaluateUnit(position + 1, unit, attachedLinks(units, position), { indexed, byUrl, budget }));
      }
    }
  }
  for (const result of results) reasons.push(...result.claim.reasons);
  const unique = uniqueReasons(reasons);
  const segments = await finalizeSegments(results);
  const factUnits = segments.filter((segment) => segment.kind === 'fact').length;
  return {
    contract: 'd02-claim-binding/1',
    verdict: unique.length === 0 ? 'pass' : 'fail',
    ...(unique.length > 0 ? { reason: primaryReason(unique) } : {}),
    reasons: unique,
    // A cap failure says nothing about whether the answer is a refusal.
    outcome: factUnits > 0 || unique.length > 0 ? 'answer' : 'refusal',
    answerChars: input.answer.length,
    answerSha256: await sha256Hex(input.answer),
    contextChars,
    sources: input.sources.length,
    units: segments.length,
    factUnits,
    boundUnits: segments.filter((segment) => segment.verdict === 'bound').length,
    evidence: segments.reduce((total, segment) => total + segment.evidence.length, 0),
    minExcerptChars: CLAIM_BINDING_LIMITS.minExcerptChars,
    segments,
  };
}
