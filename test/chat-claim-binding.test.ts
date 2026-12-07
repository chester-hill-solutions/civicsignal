import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  CLAIM_BINDING_LIMITS,
  claimBindingMode,
  claimBindingTelemetry,
  evaluateClaimBinding,
  extractLinks,
  extractQuotedSpans,
  segmentAnswer,
  type ClaimBindingSource,
} from '../src/chat-claim-binding';

/**
 * D-02 binding is a deterministic check, not a support judgement. These tests
 * pin the measured contract: exact UTF-16 substrings, same-item binding,
 * MIN 40, the length caps, hash shape, and bilingual quote forms.
 */

const URL_A = 'https://laws-lois.justice.gc.ca/en/acts/P-21/section-4.html';
const URL_B = 'https://laws-lois.justice.gc.ca/en/acts/E-2.01/section-22.html';
const URL_FR = 'https://laws-lois.justice.gc.ca/fra/lois/P-21/section-4.html';
const TEXT_A = 'No personal information shall be collected by a government institution unless it relates directly to an operating program or activity of the institution.';
const TEXT_B = 'The Chief Electoral Officer may appoint a returning officer for each electoral district in the manner prescribed by the Act.';
const TEXT_FR = 'Le ministre dépose le rapport dans les trente jours suivant la fin de l’exercice financier.';

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function sourceA(): ClaimBindingSource {
  return { corpusId: 'statutes-canada', citationUrl: URL_A, text: TEXT_A };
}

function sourceB(): ClaimBindingSource {
  return { corpusId: 'statutes-canada', citationUrl: URL_B, text: TEXT_B };
}

function answerWithQuote(quote: string, url = URL_A): string {
  return `The provision says "${quote}" [source](${url}).`;
}

describe('answer segmentation', () => {
  it('covers the answer exactly once, in order, with UTF-16 offsets', () => {
    const answer = '# Heading\n\nThe rule applies. [Source](https://example.invalid/a)\n- item one\n> quoted line\n\nFinal question?\n';
    const units = segmentAnswer(answer);
    expect(units.map((unit) => unit.text).join('')).toBe(answer);
    let offset = 0;
    for (const unit of units) {
      expect(unit.offset).toBe(offset);
      offset += unit.text.length;
    }
  });

  it('classifies structure, citation-only spans, questions and refusals as non-factual', () => {
    const answer = [
      '# Heading',
      '---',
      '',
      'See [source](https://example.invalid/a)',
      'The rule applies.',
      'Do you want the section?',
      'The retrieved material does not contain an answer to this question.',
    ].join('\n');
    const kinds = segmentAnswer(answer).map((unit) => [unit.text.trim(), unit.kind] as const);
    expect(kinds).toEqual([
      ['# Heading', 'non-factual'],
      ['---', 'non-factual'],
      ['', 'non-factual'],
      ['See [source](https://example.invalid/a)', 'non-factual'],
      ['The rule applies.', 'fact'],
      ['Do you want the section?', 'non-factual'],
      ['The retrieved material does not contain an answer to this question.', 'non-factual'],
    ]);
  });

  it('keeps list items and blockquote lines as single units', () => {
    const units = segmentAnswer('- first item. with a second sentence?\n> quoted line. still one unit?\n');
    expect(units.map((unit) => unit.text)).toEqual([
      '- first item. with a second sentence?\n',
      '> quoted line. still one unit?\n',
    ]);
  });

  it('does not split legal abbreviations or decimals', () => {
    const units = segmentAnswer('Section s. 4 applies. It costs 1.5 dollars.\n');
    expect(units).toHaveLength(2);
    expect(units[0]?.text).toBe('Section s. 4 applies. ');
    expect(units[1]?.text).toBe('It costs 1.5 dollars.\n');
  });

  it('treats French typography as written', () => {
    const answer = 'La règle s’applique. Est-ce que la loi prévoit une exception ? Oui.\n';
    const units = segmentAnswer(answer);
    expect(units.map((unit) => unit.text).join('')).toBe(answer);
    expect(units.map((unit) => unit.kind)).toEqual(['fact', 'non-factual', 'fact']);
  });
});

describe('quote and link extraction', () => {
  it('extracts straight, curly, guillemet and blockquote spans with offsets', () => {
    const unit = 'He said "the quick brown fox" and “another quoted sentence” and « le texte français »\n> The minister must table the report.';
    const spans = extractQuotedSpans(unit);
    expect(spans.map((span) => span.source)).toEqual(['straight', 'curly', 'guillemet', 'blockquote']);
    for (const span of spans) expect(unit.slice(span.offset, span.offset + span.text.length)).toBe(span.text);
  });

  it('caps excerpts per unit and drops over-long excerpts', () => {
    const many = Array.from({ length: 20 }, (_, index) => `"quote number ${index} padded to be distinct"`).join(' ');
    expect(extractQuotedSpans(many)).toHaveLength(CLAIM_BINDING_LIMITS.excerptsPerUnit);
    expect(extractQuotedSpans(`"${'a'.repeat(CLAIM_BINDING_LIMITS.excerptChars + 1)}"`)).toEqual([]);
  });

  it('extracts markdown destinations, autolinks and bare URLs but not code spans', () => {
    const links = extractLinks('See [x](https://a.example/1) and https://b.example/2. <https://c.example/3> `https://code.example/4`');
    expect(links.map((link) => link.url)).toEqual([
      'https://a.example/1',
      'https://b.example/2',
      'https://c.example/3',
    ]);
  });
});

describe('same-item excerpt binding', () => {
  it('binds an exact excerpt and records hashes, offsets and corpus id', async () => {
    const excerpt = TEXT_A.slice(0, 80);
    const answer = answerWithQuote(excerpt);
    const envelope = await evaluateClaimBinding({ answer, sources: [sourceA()] });
    expect(envelope.verdict).toBe('pass');
    expect(envelope.reason).toBeUndefined();
    expect(envelope.segments).toHaveLength(1);
    const evidence = envelope.segments[0]?.evidence[0];
    if (!evidence) throw new Error('expected one bound excerpt');
    expect(evidence.retrievedIndex).toBe(0);
    expect(evidence.corpusId).toBe('statutes-canada');
    expect(evidence.sourceUrl).toBe(URL_A);
    expect(evidence.sourceOffset).toBe(TEXT_A.indexOf(excerpt));
    expect(evidence.answerOffset).toBe(answer.indexOf(excerpt));
    expect(evidence.excerptChars).toBe(excerpt.length);
    expect(evidence.excerptSha256).toBe(sha256(excerpt));
    expect(evidence.sourceTextSha256).toBe(sha256(TEXT_A));
    expect(envelope.answerSha256).toBe(sha256(answer));
  });

  it('enforces the MIN 40 boundary: 39 refuses, 40 binds', async () => {
    const short = TEXT_A.slice(0, CLAIM_BINDING_LIMITS.minExcerptChars - 1);
    const exact = TEXT_A.slice(0, CLAIM_BINDING_LIMITS.minExcerptChars);
    const refused = await evaluateClaimBinding({ answer: answerWithQuote(short), sources: [sourceA()] });
    const accepted = await evaluateClaimBinding({ answer: answerWithQuote(exact), sources: [sourceA()] });
    expect(refused.verdict).toBe('fail');
    expect(refused.reason).toBe('excerpt-too-short');
    expect(refused.evidence).toBe(0);
    expect(accepted.verdict).toBe('pass');
    expect(accepted.evidence).toBe(1);
  });

  it('never binds a quote across items', async () => {
    const excerpt = TEXT_B.slice(0, 80);
    const envelope = await evaluateClaimBinding({ answer: answerWithQuote(excerpt, URL_A), sources: [sourceA(), sourceB()] });
    expect(envelope.verdict).toBe('fail');
    expect(envelope.reason).toBe('cross-source-excerpt');
    expect(envelope.evidence).toBe(0);
  });

  it('binds to the cited item when a second item is also cited', async () => {
    const excerpt = TEXT_B.slice(0, 80);
    const answer = `"${excerpt}" [a](${URL_A}) [b](${URL_B})`;
    const envelope = await evaluateClaimBinding({ answer, sources: [sourceA(), sourceB()] });
    expect(envelope.verdict).toBe('pass');
    expect((envelope.segments[0]?.evidence ?? []).map((evidence) => evidence.sourceUrl)).toEqual([URL_B]);
  });

  it('binds to the cited item even when the same excerpt exists in another item', async () => {
    const shared = 'The minister must table the annual report before Parliament.';
    const envelope = await evaluateClaimBinding({
      answer: answerWithQuote(shared, URL_A),
      sources: [
        { corpusId: 'corpus-a', citationUrl: URL_A, text: `Opening. ${shared} Closing.` },
        { corpusId: 'corpus-b', citationUrl: URL_B, text: `Different. ${shared} Different.` },
      ],
    });
    expect(envelope.verdict).toBe('pass');
    expect(envelope.segments[0]?.evidence[0]?.corpusId).toBe('corpus-a');
  });

  it('refuses a shared citation URL as ambiguous', async () => {
    const excerpt = TEXT_A.slice(0, 80);
    const envelope = await evaluateClaimBinding({
      answer: answerWithQuote(excerpt),
      sources: [sourceA(), { ...sourceA(), corpusId: 'statutes-canada-copy' }],
    });
    expect(envelope.verdict).toBe('fail');
    expect(envelope.reason).toBe('ambiguous-citation');
  });

  it.each([
    ['an unretrieved URL', answerWithQuote(TEXT_A.slice(0, 80), 'https://unretrieved.invalid/x'), [sourceA()], 'unretrieved-link'],
    ['no citation', `"${TEXT_A.slice(0, 80)}"`, [sourceA()], 'missing-claim-citation'],
    ['no excerpt', `The provision applies [source](${URL_A}).`, [sourceA()], 'missing-claim-evidence'],
    ['an excerpt absent from every item', answerWithQuote('This sentence was never in the retrieved material at all.'), [sourceA()], 'uncaptured-evidence'],
    ['an empty-text item', answerWithQuote(TEXT_A.slice(0, 80)), [{ corpusId: 'metadata', citationUrl: URL_A, text: '' }], 'uncaptured-evidence'],
  ])('refuses %s', async (_label, answer, sources, reason) => {
    const envelope = await evaluateClaimBinding({ answer, sources });
    expect(envelope.verdict).toBe('fail');
    expect(envelope.reasons).toContain(reason);
  });

  it('accepts a citation-only span attached immediately after its claim', async () => {
    const excerpt = TEXT_A.slice(0, 80);
    const answer = `The provision says "${excerpt}"\n[source](${URL_A})`;
    const envelope = await evaluateClaimBinding({ answer, sources: [sourceA()] });
    expect(envelope.verdict).toBe('pass');
    expect(envelope.segments[0]?.citations).toEqual([URL_A]);
  });

  it('accepts a pure bilingual refusal with no factual segments', async () => {
    for (const refusal of [
      'The retrieved material does not contain an answer to this question.',
      'Les sources consultées ne contiennent pas de réponse à cette question.',
    ]) {
      const envelope = await evaluateClaimBinding({ answer: refusal, sources: [sourceA()] });
      expect(envelope.verdict).toBe('pass');
      expect(envelope.outcome).toBe('refusal');
      expect(envelope.factUnits).toBe(0);
    }
  });

  it.each([
    ['guillemets', `« ${TEXT_FR.slice(0, 60)} »`],
    ['curly quotes', `“${TEXT_FR.slice(0, 60)}”`],
    ['straight quotes', `"${TEXT_FR.slice(0, 60)}"`],
  ])('accepts a French excerpt in %s', async (_label, quote) => {
    const envelope = await evaluateClaimBinding({
      answer: `${quote} [source](${URL_FR})`,
      sources: [{ corpusId: 'lois-canada', citationUrl: URL_FR, text: TEXT_FR }],
    });
    expect(envelope.verdict).toBe('pass');
    expect(envelope.segments[0]?.evidence[0]?.sourceUrl).toBe(URL_FR);
  });
});

describe('caps', () => {
  it('refuses an answer over 256 KiB', async () => {
    const envelope = await evaluateClaimBinding({ answer: 'a'.repeat(CLAIM_BINDING_LIMITS.answerChars + 1), sources: [sourceA()] });
    expect(envelope.verdict).toBe('fail');
    expect(envelope.reason).toBe('answer-too-long');
  });

  it('refuses more than 100 retrieved items', async () => {
    const sources = Array.from({ length: CLAIM_BINDING_LIMITS.items + 1 }, (_, index) => ({
      corpusId: 'c', citationUrl: `https://example.invalid/${index}`, text: 'text',
    }));
    const envelope = await evaluateClaimBinding({ answer: 'A sentence.', sources });
    expect(envelope.reason).toBe('too-many-items');
  });

  it('refuses one item over 2 MiB', async () => {
    const envelope = await evaluateClaimBinding({
      answer: 'A sentence.',
      sources: [{ corpusId: 'c', citationUrl: URL_A, text: 'a'.repeat(CLAIM_BINDING_LIMITS.itemChars + 1) }],
    });
    expect(envelope.reason).toBe('item-too-long');
  });

  it('refuses more than 16 MiB of context', async () => {
    const sources = Array.from({ length: 9 }, (_, index) => ({
      corpusId: 'c', citationUrl: `https://example.invalid/${index}`, text: 'a'.repeat(CLAIM_BINDING_LIMITS.itemChars),
    }));
    const envelope = await evaluateClaimBinding({ answer: 'A sentence.', sources });
    expect(envelope.reason).toBe('context-too-long');
  });

  it('refuses an answer with more than 256 units', async () => {
    const envelope = await evaluateClaimBinding({ answer: 'A sentence. '.repeat(CLAIM_BINDING_LIMITS.units + 1), sources: [sourceA()] });
    expect(envelope.reason).toBe('too-many-units');
  });

  it('stops at the measured latency budget', async () => {
    let tick = 0;
    const envelope = await evaluateClaimBinding({ answer: 'The rule applies.', sources: [sourceA()], now: () => (tick += 1000) });
    expect(envelope.verdict).toBe('fail');
    expect(envelope.reasons).toContain('latency-budget-exceeded');
  });
});

describe('envelope hygiene', () => {
  it('contains no answer text and no retrieved body', async () => {
    const excerpt = TEXT_A.slice(0, 80);
    const envelope = await evaluateClaimBinding({ answer: answerWithQuote(excerpt), sources: [sourceA()] });
    const json = JSON.stringify(envelope);
    expect(json).not.toContain(excerpt);
    expect(json).not.toContain(TEXT_A);
    expect(json).not.toContain('The provision says');
  });

  it('summarizes telemetry with hashes only, never answer or source text', async () => {
    const excerpt = TEXT_A.slice(0, 80);
    const envelope = await evaluateClaimBinding({ answer: answerWithQuote(excerpt), sources: [sourceA()] });
    const summary = claimBindingTelemetry({ mode: 'report', envelope });
    expect(summary['verdict']).toBe('pass');
    expect(summary['answerSha256']).toBe(envelope.answerSha256);
    const json = JSON.stringify(summary);
    expect(json).not.toContain(excerpt);
    expect(json).not.toContain(TEXT_A);
  });

  it('is stable across repeated evaluation', async () => {
    const input = { answer: answerWithQuote(TEXT_A.slice(0, 80)), sources: [sourceA()] };
    const first = await evaluateClaimBinding(input);
    const second = await evaluateClaimBinding(input);
    expect(second.segments.map((segment) => segment.evidence)).toEqual(first.segments.map((segment) => segment.evidence));
    expect(second.answerSha256).toBe(first.answerSha256);
  });

  it('treats an unknown flag value as off', () => {
    expect(claimBindingMode(undefined)).toBe('off');
    expect(claimBindingMode('')).toBe('off');
    expect(claimBindingMode('REPORT')).toBe('off');
    expect(claimBindingMode('bogus')).toBe('off');
    expect(claimBindingMode('report')).toBe('report');
    expect(claimBindingMode('enforce')).toBe('enforce');
  });
});

describe('property: evidence is always an exact substring of the cited item', () => {
  const words = ['the', 'minister', 'must', 'table', 'report', 'within', 'thirty', 'days', 'parliament', 'returns', 'dans', 'trente', 'jours', 'ministre', 'dépose', 'rapport'];
  function random(seed: number): () => number {
    let state = seed >>> 0;
    return () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  }

  it('holds over generated texts and excerpts', async () => {
    const next = random(42);
    for (let round = 0; round < 40; round++) {
      const text = Array.from({ length: 40 }, () => words[Math.floor(next() * words.length)]).join(' ');
      const start = Math.floor(next() * 60);
      const excerpt = text.slice(start, start + 40 + Math.floor(next() * 60));
      if (excerpt.length < CLAIM_BINDING_LIMITS.minExcerptChars) continue;
      const source: ClaimBindingSource = { corpusId: `corpus-${round % 3}`, citationUrl: `https://example.invalid/${round}`, text };
      const envelope = await evaluateClaimBinding({ answer: `“${excerpt}” ${source.citationUrl}`, sources: [source] });
      expect(envelope.verdict).toBe('pass');
      const evidence = envelope.segments.flatMap((segment) => segment.evidence);
      expect(evidence.length).toBeGreaterThan(0);
      for (const entry of evidence) {
        expect(entry.sourceUrl).toBe(source.citationUrl);
        expect(entry.retrievedIndex).toBe(0);
        const slice = source.text.slice(entry.sourceOffset, entry.sourceOffset + entry.excerptChars);
        expect(slice).toHaveLength(entry.excerptChars);
        expect(sha256(slice)).toBe(entry.excerptSha256);
      }
    }
  });
});
