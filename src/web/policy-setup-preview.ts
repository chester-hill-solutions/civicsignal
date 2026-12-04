import { normalizeForSearch } from '../text';
import type { PolicySetupDraft } from './policy-setup';
import type { WorkspaceSetupSource } from './workspace-library.server';

type MatchField = 'citation' | 'title' | 'excerpt';
type Match = { phrase: string; field: MatchField };
type PolicySetupMatch = Omit<WorkspaceSetupSource, 'excerpt'> & { matched: Match; excludedBy?: Match };

function locatePhrase(phrase: string, label: string, labelField: MatchField, excerpt: string): Match | undefined {
  const needle = normalizeForSearch(phrase);
  if (!needle) return undefined;
  if (label.includes(needle)) return { phrase, field: labelField };
  if (excerpt.includes(needle)) return { phrase, field: 'excerpt' };
  return undefined;
}

export function previewPolicySetup(draft: PolicySetupDraft, sources: WorkspaceSetupSource[], capped: boolean) {
  const lanes = { en: { term: draft.termEn, exclusions: draft.exclusionsEn }, fr: { term: draft.termFr, exclusions: draft.exclusionsFr } };
  const matches: PolicySetupMatch[] = [];
  const excluded: PolicySetupMatch[] = [];
  for (const { excerpt: savedExcerpt, ...source } of sources) {
    const lane = lanes[source.language];
    if (!lane.term) continue;
    const label = normalizeForSearch(source.label);
    const labelField = source.kind === 'gazette' ? 'title' : 'citation';
    const excerpt = normalizeForSearch(savedExcerpt ?? '');
    const matched = locatePhrase(lane.term, label, labelField, excerpt);
    if (!matched) continue;
    const excludedBy = lane.exclusions.map(phrase => locatePhrase(phrase, label, labelField, excerpt)).find(Boolean);
    if (excludedBy) excluded.push({ ...source, matched, excludedBy });
    else matches.push({ ...source, matched });
  }
  return { count: sources.length, capped, matches, excluded };
}
