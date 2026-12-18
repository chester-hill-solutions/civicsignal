import { feedAttributionSentences } from '../../../src/web/policy-file-feed';

/** Compact, structured rights notice; source-language prose keeps its lang attribute. */
export function FeedAttributionNotice({ attribution, label, sourceLanguage }: {
  attribution?: string | null;
  label: string;
  sourceLanguage?: 'en' | 'fr';
}) {
  const sentences = feedAttributionSentences(attribution);
  if (!sentences.length) return null;
  return <div className="feed-attribution" role="note" aria-label={label}>
    <p className="feed-attribution-label">{label}</p>
    <ul className="feed-attribution-list" lang={sourceLanguage}>
      {sentences.map((segments, index) => <li key={index}>
        {segments.map((segment, part) => segment.kind === 'link'
          ? <a key={part} href={segment.href} target="_blank" rel="noopener noreferrer">{segment.value}</a>
          : <span key={part}>{segment.value}</span>)}
      </li>)}
    </ul>
  </div>;
}
