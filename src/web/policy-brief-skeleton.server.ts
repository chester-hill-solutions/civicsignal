import { z } from 'zod';
import { briefSkeletonMaxBulletLength, briefSkeletonMaxBullets, briefSkeletonMaxHeadingLength,
  briefSkeletonMaxSections, type BriefSkeleton } from './policy-brief';

/**
 * AI skeleton generation for policy briefs, following the CMS agent
 * considerations: the model output is an untrusted proposal. It is parsed
 * through an allowlist schema, every bullet must cite a source from the
 * author's current selection, inputs and outputs are bounded, and any
 * failure falls back to a deterministic grouping instead of throwing.
 * Nothing here persists anything; the author saves through the normal
 * fingerprinted brief save.
 */
export const briefSkeletonModel = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

export type BriefAiRunner = (model: string, input: unknown) => Promise<unknown>;
export type BriefSkeletonMode = 'ai' | 'deterministic';

export interface BriefSkeletonReference {
  sourceKey: string; number: number; citation: string; sourceUrl: string; gazette: boolean;
}

export interface BriefSkeletonNote {
  id: string; body: string; author?: string | null;
}

type Language = 'en' | 'fr';

const lineBreak = String.fromCharCode(10);

const deterministicLabels: Record<Language, { legislation: string; gazette: string; notes: string }> = {
  en: { legislation: 'Legislation and sources', gazette: 'Gazette observations', notes: 'Staff notes' },
  fr: { legislation: 'Législation et sources', gazette: 'Observations de la Gazette', notes: 'Notes du personnel' },
};

export function deterministicBriefSkeleton({ language, references, notes }: {
  language: Language; references: BriefSkeletonReference[]; notes: BriefSkeletonNote[];
}): BriefSkeleton {
  const labels = deterministicLabels[language];
  const bulletFor = (reference: BriefSkeletonReference) => ({ text: reference.citation.slice(0, briefSkeletonMaxBulletLength), sourceKey: reference.sourceKey });
  const sectionFor = (heading: string, bullets: BriefSkeleton['sections'][number]['bullets']) =>
    (bullets.length ? { heading, bullets: bullets.slice(0, briefSkeletonMaxBullets) } : null);
  const sections = [
    sectionFor(labels.legislation, references.filter(reference => !reference.gazette).map(bulletFor)),
    sectionFor(labels.gazette, references.filter(reference => reference.gazette).map(bulletFor)),
    sectionFor(labels.notes, notes.map(note => ({ text: note.body.slice(0, briefSkeletonMaxBulletLength) }))),
  ].filter((section): section is NonNullable<typeof section> => section !== null);
  return { sections };
}

const looseSkeletonSchema = z.object({ sections: z.array(z.object({
  heading: z.string(),
  bullets: z.array(z.object({ text: z.string(), source: z.union([z.number(), z.string()]).optional() })).optional(),
})).optional() });

function resolveSourceKey(source: number | string | undefined, references: BriefSkeletonReference[]): string | undefined {
  if (source === undefined) return undefined;
  if (typeof source === 'number') return references.find(reference => reference.number === source)?.sourceKey;
  const numeric = Number(source);
  if (Number.isInteger(numeric) && String(numeric) === source.trim()) {
    return references.find(reference => reference.number === numeric)?.sourceKey;
  }
  return references.some(reference => reference.sourceKey === source) ? source : undefined;
}

export function parseBriefSkeletonOutput(text: string, references: BriefSkeletonReference[]): BriefSkeleton | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsedJson: unknown;
  try { parsedJson = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  const parsed = looseSkeletonSchema.safeParse(parsedJson);
  if (!parsed.success) return null;
  const sections: BriefSkeleton['sections'] = [];
  for (const section of (parsed.data.sections ?? []).slice(0, briefSkeletonMaxSections)) {
    const heading = section.heading.trim().slice(0, briefSkeletonMaxHeadingLength);
    if (!heading) continue;
    const bullets: BriefSkeleton['sections'][number]['bullets'] = [];
    for (const bullet of (section.bullets ?? []).slice(0, briefSkeletonMaxBullets)) {
      const bulletText = bullet.text.trim().slice(0, briefSkeletonMaxBulletLength);
      if (!bulletText) continue;
      const sourceKey = resolveSourceKey(bullet.source, references);
      if (!sourceKey) continue;
      bullets.push({ text: bulletText, sourceKey });
    }
    if (bullets.length) sections.push({ heading, bullets });
  }
  return sections.length ? { sections } : null;
}

export function buildBriefSkeletonPrompt({ language, title, references, notes }: {
  language: Language; title: string; references: BriefSkeletonReference[]; notes: BriefSkeletonNote[];
}): { system: string; user: string } {
  const system = language === 'fr'
    ? "Vous organisez la structure d'une note de breffage. Répondez uniquement avec du JSON contenant une liste sections; chaque section a un heading et des bullets avec text et source. Utilisez au plus 8 sections et 6 points par section. Chaque point doit citer un numéro de source de la liste. Utilisez uniquement les sources et notes fournies. N'inventez aucun fait, aucune citation ni aucune URL. Rédigez les titres et les points en français."
    : 'You organize a policy brief skeleton. Reply with JSON only: {"sections":[{"heading":"...","bullets":[{"text":"...","source":1}]}]}. Use at most 8 sections and 6 bullets per section. Every bullet must cite a source number from the list. Use only the provided sources and notes. Do not invent facts, citations or URLs. Write headings and bullets in English.';
  const sourceLines = references.map(reference =>
    '[' + reference.number + '] ' + reference.citation.slice(0, 240) + ' — ' + reference.sourceUrl);
  const noteLines = notes.map(note => '- ' + (note.author ? '(' + note.author + ') ' : '') + note.body.slice(0, 400));
  const user = 'Title: ' + title + lineBreak + lineBreak + 'Sources:' + lineBreak
    + sourceLines.join(lineBreak) + lineBreak + lineBreak + 'Notes:' + lineBreak + noteLines.join(lineBreak);
  return { system, user };
}

export function briefSkeletonAiText(result: unknown): string | null {
  if (typeof result === 'string') return result;
  if (!result || typeof result !== 'object') return null;
  const record = result as Record<string, unknown>;
  if (typeof record.response === 'string') return record.response;
  const choices = record.choices;
  if (Array.isArray(choices) && choices.length) {
    const first = choices[0] as Record<string, unknown>;
    const message = first.message as Record<string, unknown> | undefined;
    if (message && typeof message.content === 'string') return message.content;
    if (typeof first.text === 'string') return first.text;
  }
  return null;
}

export async function generateBriefSkeleton({ ai, language, title, references, notes }: {
  ai: { run: BriefAiRunner } | undefined; language: Language; title: string;
  references: BriefSkeletonReference[]; notes: BriefSkeletonNote[];
}): Promise<{ skeleton: BriefSkeleton; mode: BriefSkeletonMode }> {
  const deterministic = deterministicBriefSkeleton({ language, references, notes });
  if (!ai) return { skeleton: deterministic, mode: 'deterministic' };
  try {
    const prompt = buildBriefSkeletonPrompt({ language, title, references, notes });
    const result = await ai.run(briefSkeletonModel, {
      messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
      temperature: 0.2, max_tokens: 1200,
    });
    const text = briefSkeletonAiText(result);
    const parsed = text ? parseBriefSkeletonOutput(text, references) : null;
    return parsed ? { skeleton: parsed, mode: 'ai' } : { skeleton: deterministic, mode: 'deterministic' };
  } catch {
    return { skeleton: deterministic, mode: 'deterministic' };
  }
}
