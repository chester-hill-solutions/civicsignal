import type { WorkspaceStatute } from './workspace-statute.server';

export function citationLabel({ act, language, section }: Pick<WorkspaceStatute, 'act' | 'language' | 'section'>) {
  const suffix = `, ${language === 'fr' ? 'art.' : 's.'} ${section}`;
  return `${act.slice(0, Math.max(0, 240 - suffix.length))}${suffix}`;
}
