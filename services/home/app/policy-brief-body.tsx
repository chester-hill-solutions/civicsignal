import { briefCheckKey, briefSourceKey } from '../../../src/web/brief-citation';
import { assemblePolicyBrief, briefChecksCopy, gazetteBriefMetadata } from '../../../src/web/policy-brief';

export const briefContentCopy = {
  en: { sources: 'Sources', analysis: 'Staff analysis', reference: 'Source', former: 'Former user', en: 'English source', fr: 'French source' },
  fr: { sources: 'Sources', analysis: 'Analyse du personnel', reference: 'Source', former: 'Ancien compte', en: 'Source en anglais', fr: 'Source en français' },
};

export function PolicyBriefBody({ brief, title, language, heading = 'h3' }: {
  brief: Omit<ReturnType<typeof assemblePolicyBrief>, 'text'>;
  title: string;
  language: keyof typeof briefContentCopy;
  heading?: 'h2' | 'h3';
}) {
  const t = briefContentCopy[language];
  const checkCopy = briefChecksCopy[language];
  const Title = heading;
  const SectionTitle = heading === 'h2' ? 'h3' : 'h4';
  const CheckTitle = heading === 'h2' ? 'h4' : 'h5';
  return <>
    <Title>{title}</Title>
    {brief.skeleton.sections.map((section, sectionIndex) => <div key={section.heading + sectionIndex} className="policy-brief-skeleton-section">
      <SectionTitle>{section.heading}</SectionTitle>
      {section.bullets.length > 0 && <ul>{section.bullets.map((bullet, bulletIndex) => <li key={bulletIndex}>{bullet.text}
        {bullet.reference && <> <a href={'#brief-source-' + bullet.reference} aria-label={t.reference + ' ' + bullet.reference}>[{bullet.reference}]</a></>}</li>)}</ul>}
    </div>)}
    {brief.notes.map(({ note, reference }) => <article key={note.id} className="policy-brief-note">
      <p className="muted">{note.author ?? t.former} · {reference === null ? t.analysis
        : <a href={`#brief-source-${reference}`} aria-label={`${t.reference} ${reference}`}>[{reference}]</a>}</p>
      <p className="policy-note-body">{note.body}</p>
    </article>)}
    {brief.references.length > 0 && <div className="policy-brief-references">
      <SectionTitle>{t.sources}</SectionTitle>
      <ol>{brief.references.map(({ number, source }) => <li key={briefSourceKey(source)} id={`brief-source-${number}`}>
        <a lang={source.language} href={source.sourceUrl}>{source.citation}</a> <span className="muted">· {t[source.language]}</span>
        {source.gazette && <p className="muted">{gazetteBriefMetadata(source.gazette, language)}</p>}
      </li>)}</ol>
    </div>}
    {brief.provisionChecks.length > 0 && <div className="policy-brief-checks">
      <SectionTitle>{checkCopy.heading}</SectionTitle>
      {brief.provisionChecks.map(({ watch, details, events, empty }) => <div key={briefCheckKey(watch)}>
        <CheckTitle><a lang={watch.language} href={watch.sourceUrl}>{watch.citation}</a></CheckTitle>
        <ul className="policy-brief-check-details">{details.map(detail => <li key={detail}>{detail}</li>)}</ul>
        {empty ? <p>{empty}</p> : <ul className="watch-events">{events.map(event => <li key={event.id}>
          <strong>{event.kind}</strong>
          <p>{event.dates}</p>
          {event.sourceUrl && <a href={event.sourceUrl} target="_blank" rel="noopener noreferrer">{checkCopy.open}</a>}
        </li>)}</ul>}
      </div>)}
      <p className="muted">{checkCopy.coverage}</p>
    </div>}
  </>;
}
