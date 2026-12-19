import { Suspense, useEffect, useRef, useState } from 'react';
import { Await, useFetcher, useLocation } from 'react-router';
import { ExternalLink } from 'lucide-react';
import {
  clipCopyText, clipEventDate, clipListCopy, clipSection, type ClipCitationLanguage, type ClipListLanguage,
} from '../../../src/web/policy-clip-citation';
import type { ClipRecord } from '../../../src/web/policy-clips.server';
import { officialPlayerUrl } from '../../../src/parlvu/official-url';
import { Button } from '../components/ui/button';

type Language = ClipListLanguage;

/** The streamed clip read: a failed read is `unavailable`, never an empty list. */
export type ClipListState = { state: 'ok'; clips: ClipRecord[] } | { state: 'unavailable' };

export type ClipCiteResponse = {
  state: 'saved' | 'already-saved' | 'saveInvalid' | 'saveForbidden' | 'saveUnavailable';
};

// Bilingual copy for citing a clip into the file's saved sources. The shapes are
// identical, so a missing translation is a type error and a test failure.
export const clipCiteCopy = {
  en: {
    cite: 'Cite this clip', citing: 'Citing…',
    citeToBrief: 'Cite and add to brief', citingToBrief: 'Citing and opening brief…',
    saved: 'Added to saved sources.', alreadySaved: 'Already in saved sources.',
    saveInvalid: 'Couldn’t cite this clip. Try again.',
    saveForbidden: 'Your role can’t add sources to this file.',
    saveUnavailable: 'Couldn’t cite this clip right now. Try again.',
    briefUnavailable: 'Couldn’t add this clip to a brief right now.',
    excerptNote: 'Machine transcript excerpt — unofficial. Verify against the official record before quoting.',
    openOfficialRecord: 'Open the official Hansard record',
  },
  fr: {
    cite: 'Citer cet extrait', citing: 'Citation…',
    citeToBrief: 'Citer et ajouter à la note de breffage',
    citingToBrief: 'Citation et ouverture de la note de breffage…',
    saved: 'Ajouté aux sources enregistrées.', alreadySaved: 'Déjà dans les sources enregistrées.',
    saveInvalid: 'Impossible de citer cet extrait. Réessayez.',
    saveForbidden: 'Votre rôle ne permet pas d’ajouter des sources à ce dossier.',
    saveUnavailable: 'Impossible de citer cet extrait pour le moment. Réessayez.',
    briefUnavailable: 'Impossible d’ajouter cet extrait à une note de breffage pour le moment.',
    excerptNote: 'Extrait de transcription automatique — non officiel. Vérifiez le compte rendu officiel avant de citer.',
    openOfficialRecord: 'Ouvrir le compte rendu officiel du hansard',
  },
} as const;

// Copy for the embedded saved-clip group inside the unified evidence list.
export const clipEvidenceCopy = {
  en: {
    title: 'Saved clips',
    filteredEmpty: 'No clips match these filters.',
  },
  fr: {
    title: 'Extraits enregistrés',
    filteredEmpty: 'Aucun extrait ne correspond à ces filtres.',
  },
} as const;

export type ClipLanguageFilter = 'all' | 'en' | 'fr';

/** A language filter keeps clips whose saved transcript excerpts include that language. */
export function clipMatchesLanguage(clip: ClipRecord, language: ClipLanguageFilter) {
  if (language === 'all') return true;
  return clip.excerpts.some(excerpt => excerpt.language === language);
}

/** Cite the spoken language when it is known; otherwise the interface language. */
function citationLanguage(clip: ClipRecord, interfaceLanguage: Language): ClipCitationLanguage {
  const spoken = clip.excerpts.find(excerpt => excerpt.language === 'en' || excerpt.language === 'fr')?.language;
  return spoken === 'fr' ? 'fr' : spoken === 'en' ? 'en' : interfaceLanguage;
}

function CopyCitation({ clip, language }: { clip: ClipRecord; language: Language }) {
  const t = clipListCopy[language];
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const fallbackRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    // Offer the manual copy the moment the fallback appears.
    if (state !== 'manual') return;
    fallbackRef.current?.focus();
    fallbackRef.current?.select();
  }, [state]);
  const text = clipCopyText({
    title: clip.channel, eventDate: clipEventDate(clip.createdAt), inMs: clip.inMs, outMs: clip.outMs,
    language: citationLanguage(clip, language), officialUrl: clip.officialUrl,
  });
  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard-unavailable');
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      // The clipboard API is missing or refused: show the text for a manual copy.
      setState('manual');
    }
  }
  return <div className="policy-clip-copy">
    <Button type="button" variant="outline" size="touch" onPress={copy} aria-label={t.copyLabel(clip.channel)}>
      {t.copy}
    </Button>
    {state !== 'idle' && <p className="policy-clip-copy-status" role={state === 'manual' ? 'alert' : 'status'}>
      {state === 'copied' ? t.copied : t.copyFailed}
    </p>}
    {state === 'manual' && <textarea ref={fallbackRef} className="policy-clip-copy-fallback" readOnly rows={4}
      value={text} aria-label={t.citationText} />}
  </div>;
}

function CiteClip({ clip, language, destination }: {
  clip: ClipRecord; language: Language; destination: string;
}) {
  const t = clipCiteCopy[language];
  const fetcher = useFetcher<ClipCiteResponse>();
  const busy = fetcher.state !== 'idle';
  const state = busy ? undefined : fetcher.data?.state;
  const done = state === 'saved' || state === 'already-saved';
  const message = state === 'saved' ? t.saved : state === 'already-saved' ? t.alreadySaved
    : state === 'saveInvalid' ? t.saveInvalid : state === 'saveForbidden' ? t.saveForbidden
      : state === 'saveUnavailable' ? t.saveUnavailable : '';
  const failed = state === 'saveInvalid' || state === 'saveForbidden' || state === 'saveUnavailable';
  return <fetcher.Form method="post" action={destination} className="policy-clip-copy"
    onSubmit={event => { if (done || busy) event.preventDefault(); }}>
    <input type="hidden" name="intent" value="cite-clip" />
    <input type="hidden" name="clipId" value={clip.id} />
    <input type="hidden" name="language" value={citationLanguage(clip, language)} />
    <Button type="submit" variant="outline" size="touch" aria-disabled={done || busy || undefined}>
      {busy ? t.citing : t.cite}
    </Button>
    {message && <p className="policy-clip-copy-status" role={failed ? 'alert' : 'status'}>{message}</p>}
  </fetcher.Form>;
}

/** One action from a saved clip: cite it into saved sources and open the brief with it selected. */
function CiteClipToBrief({ clip, language, destination }: {
  clip: ClipRecord; language: Language; destination: string;
}) {
  const t = clipCiteCopy[language];
  const fetcher = useFetcher<ClipCiteResponse>();
  const busy = fetcher.state !== 'idle';
  const state = busy ? undefined : fetcher.data?.state;
  const message = state === 'saveInvalid' ? t.saveInvalid
    : state === 'saveForbidden' ? t.saveForbidden
      : state === 'saveUnavailable' ? t.briefUnavailable : '';
  const failed = state === 'saveInvalid' || state === 'saveForbidden' || state === 'saveUnavailable';
  return <fetcher.Form method="post" action={destination} className="policy-clip-copy"
    onSubmit={event => { if (busy) event.preventDefault(); }}>
    <input type="hidden" name="intent" value="cite-clip-to-brief" />
    <input type="hidden" name="clipId" value={clip.id} />
    <input type="hidden" name="language" value={citationLanguage(clip, language)} />
    <Button type="submit" variant="outline" size="touch" aria-disabled={busy || undefined}>
      {busy ? t.citingToBrief : t.citeToBrief}
    </Button>
    {message && <p className="policy-clip-copy-status" role={failed ? 'alert' : 'status'}>{message}</p>}
  </fetcher.Form>;
}

function ClipItem({ clip, language, highlighted, canWrite, canCiteToBrief, destination, embedded }: {
  clip: ClipRecord; language: Language; highlighted: boolean; canWrite: boolean;
  canCiteToBrief: boolean; destination: string; embedded: boolean;
}) {
  const t = clipListCopy[language];
  const cite = clipCiteCopy[language];
  const itemRef = useRef<HTMLLIElement>(null);
  const date = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  });
  const playerUrl = officialPlayerUrl(clip.officialUrl);
  useEffect(() => {
    // The list streams in after first paint, so the browser cannot scroll to
    // S6's duplicate link target on its own when the item mounts.
    if (highlighted) itemRef.current?.scrollIntoView({ block: 'start' });
  }, [highlighted]);
  return <li ref={itemRef} id={`clip-${clip.id}`} tabIndex={-1}
    className={highlighted ? 'policy-clip policy-clip-target' : 'policy-clip'}>
    <div className="policy-clip-head">
      {embedded
        ? <h4 className="workspace-editorial-title">{clip.channel}</h4>
        : <h3 className="workspace-editorial-title">{clip.channel}</h3>}
      <p className="policy-clip-range">
        <span className="sr-only">{t.range}: </span>{clipSection(clip.inMs, clip.outMs)}
      </p>
    </div>
    {highlighted && <p className="policy-clip-linked">{t.linked}</p>}
    {clip.note && <p className="policy-clip-note"><span className="policy-clip-label">{t.note}:</span> {clip.note}</p>}
    {clip.excerpts.length > 0 && <details className="policy-clip-excerpts">
      <summary>{t.excerpt}</summary>
      {clip.excerpts.map(excerpt => <div key={excerpt.id}>
        <p className="workspace-editorial-meta">
          {clipSection(excerpt.startMs, excerpt.endMs)}
          {excerpt.language && excerpt.language !== 'und' ? ` · ${excerpt.language.toUpperCase()}` : ''}
        </p>
        <p className="policy-note-body" lang={excerpt.language && excerpt.language !== 'und' ? excerpt.language : undefined}>
          {excerpt.text}
        </p>
      </div>)}
      <p className="policy-clip-excerpt-note">{cite.excerptNote}</p>
    </details>}
    <p className="workspace-editorial-meta">
      {t.savedBy} {clip.author ?? t.former} · <time dateTime={new Date(clip.createdAt).toISOString()}>
        {date.format(clip.createdAt)}</time>
    </p>
    <div className="policy-clip-actions">
      {playerUrl && <a href={playerUrl} target="_blank" rel="noopener noreferrer"
        aria-label={`${t.open}: ${clip.channel}`}>
        {t.open}<ExternalLink aria-hidden="true" size={13} />
      </a>}
      {clip.officialRecordUrl && <a href={clip.officialRecordUrl} target="_blank" rel="noopener noreferrer"
        aria-label={`${cite.openOfficialRecord}: ${clip.channel}`}>
        {cite.openOfficialRecord}<ExternalLink aria-hidden="true" size={13} />
      </a>}
      <CopyCitation clip={clip} language={language} />
      {canWrite && <CiteClip clip={clip} language={language} destination={destination} />}
      {canWrite && canCiteToBrief && <CiteClipToBrief clip={clip} language={language} destination={destination} />}
    </div>
  </li>;
}

/**
 * The policy file's clip list (S7). The read is streamed by the route loader,
 * so this section never blocks the file itself; a rejected read renders the
 * honest unavailable state through the Await error element as well.
 */
export function PolicyFileClips({ language, clips, canWrite, canCiteToBrief = true, destination,
  embedded = false, languageFilter = 'all', emptyMessage }: {
  language: Language; clips: Promise<ClipListState>; canWrite: boolean;
  canCiteToBrief?: boolean; destination: string;
  embedded?: boolean; languageFilter?: ClipLanguageFilter; emptyMessage?: string;
}) {
  const t = clipListCopy[language];
  const embeddedCopy = clipEvidenceCopy[language];
  const { hash } = useLocation();
  const content = <>
    {!canWrite && <p className="muted">{t.viewer}</p>}
    <Suspense fallback={<p className="muted" role="status">{t.loading}</p>}>
      <Await resolve={clips} errorElement={<p className="muted" role="alert">{t.unavailable}</p>}>
        {read => {
          if (read.state === 'unavailable') return <p className="muted" role="alert">{t.unavailable}</p>;
          if (read.clips.length === 0) return <p className="muted">{embedded && emptyMessage ? emptyMessage : t.empty}</p>;
          const visibleClips = languageFilter === 'all'
            ? read.clips : read.clips.filter(clip => clipMatchesLanguage(clip, languageFilter));
          if (visibleClips.length === 0) return <p className="muted">{embeddedCopy.filteredEmpty}</p>;
          return <ul className="workspace-list policy-clips">
            {visibleClips.map(clip => <ClipItem key={clip.id} clip={clip} language={language}
              highlighted={hash === `#clip-${clip.id}`} canWrite={canWrite}
              canCiteToBrief={canCiteToBrief} destination={destination} embedded={embedded} />)}
          </ul>;
        }}
      </Await>
    </Suspense>
  </>;
  if (!embedded) return <section className="workspace-section policy-clips-section" aria-labelledby="policy-clips-title">
    <h2 id="policy-clips-title">{t.title}</h2>
    {content}
  </section>;
  return <section data-evidence-group="clip" aria-labelledby="policy-clips-title">
    <h3 id="policy-clips-title">{embeddedCopy.title}</h3>
    {content}
  </section>;
}