/**
 * Brief editor accessibility and 320px contract (design 6.6, 6.7 and S6).
 *
 * These are source-contract checks. The repository has no DOM test
 * infrastructure (no jsdom, no React Testing Library) and this wave cannot
 * deploy, so nothing here renders the editor: each assertion pins the markup,
 * copy or focus behaviour a rendered pass would otherwise verify.
 *
 * Visual screenshots at 320px are still a preview-deploy review step. The five
 * frames to shoot, in EN and FR, are:
 *   1. empty editor
 *   2. drafting (blocks, citation chips and save controls)
 *   3. proposal sheet (open: it is a full-screen sheet at 320)
 *   4. conflict banner
 *   5. broken citation (chip and reference list)
 * On each frame check design 6.6: one column, no horizontal scroll, long
 * citations wrap, touch targets are 44px.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { briefEditorCopy } from '../services/home/app/brief-editor-copy';

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/**
 * JSX opening tags for a component. Quote and brace state are tracked so a
 * `>` inside an attribute value (`onPress={() => ...}`) does not end the tag.
 */
function openingTags(markup: string, name: string): string[] {
  const tags: string[] = [];
  const marker = `<${name}`;
  let index = markup.indexOf(marker);
  while (index !== -1) {
    const after = markup[index + marker.length];
    if (after !== undefined && !/[\s/>]/.test(after)) {
      index = markup.indexOf(marker, index + marker.length);
      continue;
    }
    let end = index + marker.length;
    let depth = 0;
    let quote: string | null = null;
    for (; end < markup.length; end += 1) {
      const char = markup[end];
      if (quote) {
        if (char === quote && markup[end - 1] !== '\\') quote = null;
        continue;
      }
      if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
      if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      else if (char === '>' && depth === 0) break;
    }
    tags.push(markup.slice(index, end + 1));
    index = markup.indexOf(marker, end + 1);
  }
  return tags;
}

describe('brief editor keyboard contract', () => {
  const editor = source('services/home/app/brief-editor.tsx');

  it('renders every action as a native control, never a clickable div or a drag handle', () => {
    expect(editor).not.toContain('onClick=');
    expect(editor).not.toContain('role="button"');
    expect(editor).not.toContain('draggable');
    expect(editor).not.toMatch(/onDrag(Start|Over|End|Enter|Leave)?=/);
  });

  it('uses tabIndex only for programmatic focus, never to trap or reorder focus', () => {
    const targets = editor.match(/tabIndex=\{-1\}/g) ?? [];
    expect(targets).toHaveLength(3);
    expect(editor).not.toContain('tabIndex={0}');
    expect(editor).not.toMatch(/tabIndex=\{[1-9]/);
    expect(editor).toMatch(/<section ref=\{panelRef\} tabIndex=\{-1\} aria-labelledby="brief-proposal-title"/);
    expect(editor).toMatch(/<div ref=\{bannerRef\} tabIndex=\{-1\} role="region"/);
    // The editor surface is the fallback landing point when Escape hides the conflict banner.
    expect(editor).toMatch(/<section ref=\{surfaceRef\} tabIndex=\{-1\} className="workspace-surface"/);
  });

  it('gives every button a type and a name: visible text, or an aria-label when icon-only', () => {
    const buttons = openingTags(editor, 'Button');
    expect(buttons.length).toBeGreaterThan(0);
    for (const tag of buttons) {
      expect(tag, tag).toContain('type="button"');
      const start = editor.indexOf(tag);
      const body = editor.slice(start + tag.length, editor.indexOf('</Button>', start)).trim();
      expect(body.length, tag).toBeGreaterThan(0);
      if (/^[×↑↓]$/.test(body)) expect(tag, tag).toContain('aria-label=');
    }
  });

  it('names create, add block, cite, save, accept, dismiss and conflict actions', () => {
    for (const name of ['t.addBlock', 't.cite', 't.saveDraft', 't.saveFinal',
      't.proposalAccept', 't.proposalAcceptAll', 't.proposalClose', 't.proposalRegenerate',
      't.copyMine', 't.reloadSaved', 't.moveBlockUp(position)', 't.moveBlockDown(position)',
      't.removeBlock(position)', 't.removeCitation', 't.blockTypeLabelAt(position)',
      't.headingLevelAt(position)', 't.textRunLabel(position, runIndex + 1)']) {
      expect(editor, name).toContain(name);
    }
  });

  it('moves focus into the proposal sheet when it opens and back to the mode that opened it', () => {
    expect(editor).toContain('if (active) { panelRef.current?.focus(); return; }');
    expect(editor).toContain('modeButtons.current.get(mode)?.focus()');
    expect(editor).toMatch(/\}, \[active\]\);/);
  });

  it('moves focus to the first accepted block after a proposal decision', () => {
    expect(editor).toContain('element.focus(); return;');
    expect(editor).toContain('panelRef.current?.focus();');
  });

  it('closes the proposal sheet on Escape', () => {
    expect(editor).toMatch(/onKeyDown=\{event => \{ if \(event\.key === 'Escape'\) \{ event\.stopPropagation\(\); dismiss\(\); \} \}\}/);
  });

  it('closes an open citation chip on Escape and returns focus to its summary', () => {
    expect(editor).toContain("event.key !== 'Escape' || !event.currentTarget.open");
    expect(editor).toContain('event.currentTarget.open = false');
    expect(editor).toContain("event.currentTarget.querySelector('summary')?.focus()");
  });

  it('reorders blocks by keyboard controls, never by drag alone', () => {
    expect(editor).toContain('event.altKey');
    expect(editor).toContain("event.key === 'ArrowUp'");
    expect(editor).toContain("event.key === 'ArrowDown'");
    expect(editor).toContain("dispatch({ type: 'block-moved', blockId: block.id, direction: 'up' })");
    expect(editor).toContain("dispatch({ type: 'block-moved', blockId: block.id, direction: 'down' })");
    expect(editor).not.toContain('draggable');
  });

  it('focuses the conflict banner on appearance and offers both recoveries', () => {
    expect(editor).toContain('conflictRef.current?.focus()');
    expect(editor).toContain("if (state.status === 'conflict' && !conflictDismissed)");
    for (const action of ['t.copyMine', 't.reloadSaved']) expect(editor).toContain(action);
  });

  it('hides the conflict banner on Escape without touching the document, and can re-show it', () => {
    expect(editor).toContain("const [dismissedConflict, setDismissedConflict] = useState<BriefEditorState['conflict']>(null);");
    expect(editor).toMatch(/if \(event\.key !== 'Escape'\) return;\s*event\.stopPropagation\(\);\s*onDismiss\(\);/);
    // Hiding is a view decision only: no reducer dispatch, no document replacement.
    const dismiss = editor.slice(editor.indexOf('function dismissConflict()'), editor.indexOf('function addBlock('));
    expect(dismiss).not.toContain('dispatch(');
    expect(dismiss).toContain('(field ?? surfaceRef.current)?.focus()');
    expect(editor).toContain('onPress={() => setDismissedConflict(null)}');
    expect(editor).toContain('{t.showConflict}');
    expect(briefEditorCopy.en.showConflict).toBe('Show conflict details');
    expect(briefEditorCopy.fr.showConflict).toBe('Afficher les détails du conflit');
  });

  it('saves from the keyboard with the same path as the Save button', () => {
    expect(editor).toContain("(event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's'");
    expect(editor).toContain("void saveRef.current('draft');");
  });
});

describe('brief editor live regions', () => {
  const editor = source('services/home/app/brief-editor.tsx');
  const t = briefEditorCopy;

  it('announces save results in the persistent polite status region', () => {
    expect(editor).toMatch(/<p className="policy-brief-save-feedback" role="status" aria-live="polite">\s*\{liveAnnouncement\(t, state, readOnly\)\}/);
    expect(editor).toMatch(/function liveAnnouncement[\s\S]*?return announcementText\(t, state\.announcement\)/);
    for (const mapping of [
      "case 'saved-draft': return t.announcements.savedDraft(announcement.version);",
      "case 'saved-final': return t.announcements.savedFinal(announcement.version);",
      "case 'save-failed': return t.announcements.saveFailed;",
    ]) expect(editor).toContain(mapping);
  });

  it('announces the AI proposal run, result and failure', () => {
    // Running is announced by the editor's one region, not a second live paragraph in the panel.
    expect(editor).toContain("{state.proposal.phase === 'pending' && <p className=\"muted\">{t.aiRunning}</p>}");
    expect(editor).toContain("(state.proposal.phase === 'pending' ? t.aiRunning : '')");
    expect(editor).toContain('<h4>{t.proposalReady}</h4>');
    expect(editor).toContain("case 'proposal-ready': return t.announcements.proposalReady(t.proposalModes[announcement.mode]);");
    expect(editor).toContain("case 'proposal-failed': return t.announcements.proposalFailed;");
    expect(editor).toContain("{state.proposal.phase === 'failed' && <p className=\"muted\">{proposalFailureText(t, state.proposal)}</p>}");
    expect(editor).toContain("case 'conflict': return t.proposalStale;");
  });

  it('keeps exactly one polite live region in the editor tree, and one announcement per save', () => {
    expect(editor.match(/aria-live="polite"/g) ?? []).toHaveLength(1);
    expect(editor.match(/role="status"/g) ?? []).toHaveLength(1);
    expect(editor).not.toContain('aria-live="assertive"');
    expect(editor).toMatch(/<p className="policy-brief-save-feedback" role="status" aria-live="polite">/);
    // One source wins per render (a chain of ||, never concatenation), so one save is one message.
    expect(editor).toContain('function liveAnnouncement');
    expect(editor).toMatch(/\{liveAnnouncement\(t, state, readOnly\)\}/);
    for (const covered of ['announcementText(t, state.announcement)',
      "(state.proposal.phase === 'pending' ? t.aiRunning : '')", 'finalBlockerText(t, state)']) {
      expect(editor).toContain(covered);
    }
    // The old second path is plain text now: the status line carries no live attribute.
    expect(editor).toContain('<p className="muted">{statusLine}</p>');
  });

  it('announces a conflict exactly once: the polite region speaks, the banner is a focusable region', () => {
    // The banner is not a second (assertive) announcement path; focus reads it.
    expect(editor).toMatch(/<div ref=\{bannerRef\} tabIndex=\{-1\} role="region" aria-labelledby="brief-conflict-title"/);
    expect(editor).not.toMatch(/<div ref=\{bannerRef\}[^>]*role="alert"/);
    expect(editor).toContain('<p id="brief-conflict-title">{t.conflict}</p>');
    // The one polite region keeps the conflict announcement, exactly once.
    const announcer = editor.slice(editor.indexOf('function announcementText'), editor.indexOf('export function BriefEditor'));
    expect(announcer.match(/case 'conflict':/g) ?? []).toHaveLength(1);
    expect(announcer).toContain("case 'conflict': return t.announcements.conflict;");
    // The final guard announces through the same region.
    expect(editor).toContain("case 'final-blocked': return t.announcements.finalBlocked;");
    expect(editor).toContain('finalBlockerText(t, state)');
  });

  it('pins the exact EN and FR announcement copy', () => {
    expect(t.en.announcements.savedDraft(3)).toBe('Draft saved as version 3.');
    expect(t.fr.announcements.savedDraft(3)).toBe('Brouillon enregistré comme version 3.');
    expect(t.en.announcements.savedFinal(4)).toBe('Brief saved as final, version 4.');
    expect(t.fr.announcements.savedFinal(4)).toBe('Note enregistrée comme finale, version 4.');
    expect(t.en.announcements.conflict).toBe('This brief changed while you were editing. Copy your text or reload.');
    expect(t.fr.announcements.conflict).toBe('Cette note a changé pendant votre rédaction. Copiez votre texte ou rechargez.');
    expect(t.en.announcements.finalBlocked).toBe('Can’t save as final yet. Resolve the broken citations and unverified markers.');
    expect(t.fr.announcements.finalBlocked).toBe('Impossible d’enregistrer comme finale pour l’instant. Résolvez les citations brisées et les marqueurs non vérifiés.');
    expect(t.en.announcements.proposalReady('Draft')).toBe('AI Draft proposal ready for review.');
    expect(t.fr.announcements.proposalReady('Brouillon')).toBe('Proposition de l’IA (Brouillon) prête à vérifier.');
    expect(t.en.announcements.proposalFailed).toBe('Couldn’t get a proposal. Your brief is unchanged.');
    expect(t.fr.announcements.proposalFailed).toBe('Impossible d’obtenir une proposition. Votre note est inchangée.');
  });

  it('keeps every announcement translated', () => {
    expect(t.en.announcements.savedDraft(1)).not.toBe(t.fr.announcements.savedDraft(1));
    expect(t.en.announcements.savedFinal(1)).not.toBe(t.fr.announcements.savedFinal(1));
    expect(t.en.announcements.conflict).not.toBe(t.fr.announcements.conflict);
    expect(t.en.announcements.finalBlocked).not.toBe(t.fr.announcements.finalBlocked);
    expect(t.en.announcements.proposalReady('Draft')).not.toBe(t.fr.announcements.proposalReady('Brouillon'));
    expect(t.en.announcements.proposalFailed).not.toBe(t.fr.announcements.proposalFailed);
  });
});

describe('brief editor 44px target audit', () => {
  const editor = source('services/home/app/brief-editor.tsx');
  const appCss = source('services/home/app/app.css');
  const button = source('services/home/components/ui/button.tsx');
  const input = source('services/home/components/ui/input.tsx');

  it('defines touch sizes as 44px in the shared primitives', () => {
    expect(button).toMatch(/touch: "min-h-11/);
    expect(button).toContain('"icon-touch": "size-11"');
    expect(input).toMatch(/touch: "min-h-11/);
  });

  it('gives every editor button a touch target', () => {
    for (const tag of openingTags(editor, 'Button')) expect(tag, tag).toMatch(/size="(touch|icon-touch)"/);
    expect(editor).not.toMatch(/size="(xs|sm|lg|icon|icon-xs|icon-sm|icon-lg|default)"/);
  });

  it('gives the text run, selects, overflow menu and citation disclosure 44px targets', () => {
    for (const tag of openingTags(editor, 'Input')) expect(tag, tag).toContain('size="touch"');
    for (const tag of openingTags(editor, 'NativeSelect')) expect(tag, tag).toContain('size="touch"');
    for (const tag of openingTags(editor, 'summary')) expect(tag, tag).toContain('min-h-11');
    // The citation chip wraps its long citation; the overflow summary is a menu button.
    expect(editor).toContain('<summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2 px-3 py-2">');
  });

  it('gives every editor link a 44px target', () => {
    for (const tag of openingTags(editor, 'Link')) expect(tag, tag).toContain('min-h-11');
    for (const tag of openingTags(editor, 'a')) expect(tag, tag).toContain('min-h-11');
  });

  it('sizes the conflict fallback textarea for reading and selection', () => {
    const textareas = openingTags(editor, 'Textarea');
    expect(textareas).toHaveLength(1);
    expect(textareas[0]).toContain('rows={8}');
    expect(textareas[0]).toContain('readOnly');
  });

  it('keeps list actions and notices at 44px in CSS', () => {
    expect(appCss).toMatch(/\.policy-saved-brief-list a \{[^}]*min-block-size: 2\.75rem;/);
    expect(appCss).toMatch(/\.workspace-notice a \{[^}]*min-block-size: 2\.75rem;/);
    expect(appCss).toMatch(/\.policy-file-actions > a \{[^}]*min-block-size: 2\.75rem;/);
    expect(appCss).toMatch(/\.policy-brief-disclosure > summary \{[^}]*min-block-size: 2\.75rem;/);
  });

  it('collapses secondary brief help and history into native disclosures without hiding selection', () => {
    const prepare = source('services/home/app/routes/policy-brief.tsx');
    const review = source('services/home/app/brief-correction-review.tsx');
    expect(prepare).toContain('<details className="policy-brief-disclosure">');
    expect(prepare).toContain('<summary className="min-h-11">{t.selectionHelp}</summary>');
    expect(prepare).toContain('<summary className="min-h-11">{t.skeletonHelp}</summary>');
    expect(prepare).toContain('<input type="checkbox" checked={checked}');
    expect(editor).toContain('<details className="workspace-section policy-brief-disclosure">');
    expect(review).toContain('<details className="policy-brief-disclosure">');
    expect(review).toContain('<summary className="min-h-11">{t.scope}</summary>');
  });
});

describe('brief editor 320px contract', () => {
  const editor = source('services/home/app/brief-editor.tsx');
  const appCss = source('services/home/app/app.css');
  const surfaces = source('services/home/app/workspace-surfaces.css');

  it('is one column below the large breakpoint', () => {
    expect(editor).toContain('className="grid min-w-0 gap-6 lg:grid-cols-3"');
    expect(editor).toContain('className="grid min-w-0 gap-6 lg:col-span-2"');
    expect(editor).not.toMatch(/(?<!lg:)grid-cols-[0-9]/);
  });

  it('wraps long citations instead of truncating them', () => {
    // The citation chip summary wraps its long source label; every summary
    // (including the overflow menu button) is a 44px target.
    expect(editor).toContain('<summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2 px-3 py-2">');
    for (const tag of openingTags(editor, 'summary')) expect(tag, tag).toContain('min-h-11');
    expect(editor).toContain('min-w-0 break-words');
    expect(editor).toContain('flex min-w-0 flex-wrap items-baseline gap-2');
    expect(editor).toContain('break-all underline underline-offset-4');
    expect(editor).not.toContain('truncate');
    expect(editor).not.toContain('whitespace-nowrap');
    expect(editor).not.toContain('overflow-x');
  });

  it('turns the proposal panel into a full-screen sheet', () => {
    expect(editor).toContain("'workspace-section fixed inset-0 z-50 overflow-auto bg-background p-4 lg:static lg:z-auto lg:overflow-visible lg:bg-transparent lg:p-0'");
  });

  it('uses no fixed widths that could overflow the viewport', () => {
    expect(editor).not.toMatch(/\b(?:min-)?w-\[/);
    const widths = editor.match(/(?<![\w-])(?:min-|max-)?w-[^\s"']+/g) ?? [];
    expect([...new Set(widths)].sort()).toEqual(['max-w-40', 'max-w-48', 'min-w-0']);
    for (const tag of openingTags(editor, 'NativeSelect')) expect(tag, tag).toContain('max-w-');
  });

  it('wraps the page and the toolbar and lets every track shrink', () => {
    expect(surfaces).toMatch(/\.workspace-surface \{[^}]*overflow-wrap: anywhere;/);
    expect(surfaces).toMatch(/\.workspace-surface-header > \*, \.workspace-overview > \* \{\s*min-inline-size: 0;/);
    expect(appCss).toMatch(/\.policy-brief-grid > \* \{ min-inline-size: 0; \}/);
    expect(appCss).toMatch(/\.policy-file-actions \{ display: flex; flex-wrap: wrap;/);
    expect(editor).toContain('className="flex flex-wrap items-center gap-2"');
  });

  it('collapses the block toolbar into a native overflow menu at 320', () => {
    expect(editor).toContain("const narrowToolbarQuery = '(width < 22rem)'");
    expect(editor).toContain('useSyncExternalStore(subscribeNarrowToolbar');
    expect(editor).toContain('function ToolbarOverflow');
    expect(editor).toMatch(/<details className="policy-brief-overflow"/);
    expect(editor).toMatch(/<summary aria-label=\{labelAt\}\s*className="[^"]*min-h-11/);
    // The same controls render inline or inside the menu: nothing is duplicated.
    expect(editor).toContain('const secondaryControls = <>');
    expect(editor).toMatch(/\{narrow\s*\? <ToolbarOverflow label=\{t\.moreActions\} labelAt=\{t\.moreActionsAt\(position\)\}>\{secondaryControls\}<\/ToolbarOverflow>\s*: secondaryControls\}/);
    // Every block action stays reachable in one of the two layouts.
    for (const action of ['t.moveBlockUp(position)', 't.moveBlockDown(position)', 't.removeBlock(position)',
      't.blockTypeLabelAt(position)', 't.headingLevelAt(position)']) expect(editor).toContain(action);
    expect(briefEditorCopy.en.moreActions).toBe('More actions');
    expect(briefEditorCopy.fr.moreActions).toBe('Autres actions');
    expect(briefEditorCopy.en.moreActionsAt(3)).toBe('More actions for block 3');
    expect(briefEditorCopy.fr.moreActionsAt(3)).toBe('Autres actions pour le bloc 3');
  });

  it('keeps the conflict banner sticky under the header at 320, never a fixed overlay', () => {
    expect(editor).toContain('className="workspace-notice policy-brief-conflict"');
    expect(appCss).toMatch(/@media \(width < 22rem\) \{\s*\.policy-brief-conflict \{\s*position: sticky;\s*inset-block-start: 3\.5rem;[^}]*z-index: 30;/);
    expect(appCss).not.toMatch(/\.policy-brief-conflict \{[^}]*position: fixed/);
  });

  it('keeps 44px targets at 320 (see the 44px audit)', () => {
    expect(editor).toContain('size="touch"');
    expect(editor).toContain('size="icon-touch"');
  });
});

describe('brief entry points', () => {
  it('renders create as a native link or button with a touch target', () => {
    const list = source('services/home/app/routes/policy-saved-briefs.tsx');
    expect(list).toMatch(/<Link[^>]*data-slot="button"[\s\S]*?buttonVariants\(\{ size: 'touch' \}\)[^>]*>\{t\.newBrief\}<\/Link>/);
    const file = source('services/home/app/routes/policy-brief.tsx');
    expect(file).toMatch(/<Button type="submit" size="touch"[^>]*>\s*\{pending \? t\.startingAuthored : t\.startAuthored\}<\/Button>/);
  });
});