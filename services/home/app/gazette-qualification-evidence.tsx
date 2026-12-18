import type { GazetteQualificationEvidenceSummary } from '../../../src/admin/gazette-qualification-evidence';
import { DescriptionDetails, DescriptionItem, DescriptionList, DescriptionTerm } from '../components/ui/description-list';

export const gazetteEvidenceHeadingId = 'gazette-qualification-evidence';

const copy = {
  en: {
    heading: 'Gazette Part II qualification evidence',
    source: 'English source · regular issues',
    boundary: 'Read-only comparison. Settings, narrative evidence and the declared job cron do not establish qualification, scheduled execution or pipeline health.',
    state: {
      'unavailable': 'Evidence unavailable',
      'mismatched': 'Evidence mismatch',
      'missing-records': 'Expected IDs from the supplied manifest are missing from the observed export',
      'complete-local-replay': 'Local comparison complete',
    },
    unavailable: {
      'manifest-unavailable': 'Independent issue manifest',
      'observed-export-unavailable': 'English observed record ID export',
      'receipt-unavailable': 'Local replay receipt matching this scope and issue',
    },
    missing: 'Artifacts unavailable for this exact scope:',
    mismatch: 'The supplied artifacts could not establish a matching comparison for this exact scope and issue.',
    basis: {
      'synthetic-fixture': 'Synthetic test fixture',
      'detached-local-replay': 'Detached local replay',
    },
    issue: 'Issue',
    volume: 'Volume',
    counts: { official: 'Expected IDs (supplied manifest)', observed: 'Observed record IDs', missing: 'Missing IDs', unexpected: 'Unexpected IDs' },
    hostedIntro: 'Artifacts needed for hosted qualification review:',
    hosted: {
      'independent-official-manifest': 'Independent official issue manifest',
      'language-specific-observed-export': 'English observed record ID export',
      'language-specific-scheduled-receipts': 'English scheduled run receipts for the exact scope',
    },
  },
  fr: {
    heading: 'Preuves de qualification de la Gazette, Partie II',
    source: 'Source anglaise · numéros réguliers',
    boundary: 'Comparaison en lecture seule. Les paramètres, les éléments descriptifs et la planification déclarée ne prouvent ni la qualification, ni une exécution planifiée, ni le bon fonctionnement du pipeline.',
    state: {
      'unavailable': 'Preuves indisponibles',
      'mismatched': 'Preuves non concordantes',
      'missing-records': 'Des identifiants attendus selon le manifeste fourni sont absents de l’export observé',
      'complete-local-replay': 'Comparaison locale complète',
    },
    unavailable: {
      'manifest-unavailable': 'Manifeste indépendant du numéro',
      'observed-export-unavailable': 'Export des identifiants observés en anglais',
      'receipt-unavailable': 'Reçu de réexécution locale pour cette portée et ce numéro',
    },
    missing: 'Pièces indisponibles pour cette portée exacte :',
    mismatch: 'Les pièces fournies n’ont pas permis d’établir une comparaison concordante pour cette portée et ce numéro précis.',
    basis: {
      'synthetic-fixture': 'Données d’essai synthétiques',
      'detached-local-replay': 'Réexécution locale isolée',
    },
    issue: 'Numéro',
    volume: 'Volume',
    counts: { official: 'Identifiants attendus (manifeste fourni)', observed: 'Identifiants observés', missing: 'Identifiants manquants', unexpected: 'Identifiants inattendus' },
    hostedIntro: 'Pièces requises pour l’examen de qualification en environnement hébergé :',
    hosted: {
      'independent-official-manifest': 'Manifeste officiel indépendant du numéro',
      'language-specific-observed-export': 'Export des identifiants observés en anglais',
      'language-specific-scheduled-receipts': 'Reçus d’exécution planifiée en anglais pour cette portée exacte',
    },
  },
};

const artifactGaps = ['manifest-unavailable', 'observed-export-unavailable', 'receipt-unavailable'] as const;

export function GazetteQualificationEvidence({ summary, language }: {
  summary: GazetteQualificationEvidenceSummary;
  language: 'en' | 'fr';
}) {
  const t = copy[language];
  const missing = artifactGaps.filter(artifact => summary.reasonCodes.includes(artifact));
  const { counts } = summary;

  return <section className="my-4 space-y-2 rounded-md border p-4">
    <h4 id={gazetteEvidenceHeadingId} tabIndex={-1} className="font-semibold">{t.heading}</h4>
    <p>{t.source}</p>
    <p role="status">{t.state[summary.state]}</p>
    <p>{t.boundary}</p>
    {missing.length > 0 && <>
      <p>{t.missing}</p>
      <ul className="list-disc space-y-1 ps-5">{missing.map(artifact => <li key={artifact}>{t.unavailable[artifact]}</li>)}</ul>
    </>}
    {summary.state === 'mismatched' && !counts && <p>{t.mismatch}</p>}
    {summary.basis && <p>{t.basis[summary.basis]}</p>}
    {summary.window && <p>
      {t.volume} {summary.window.volume} · {t.issue} {summary.window.issueNumber} ·{' '}
      <time dateTime={summary.window.issueDate}>{summary.window.issueDate}</time>
    </p>}
    {counts && <DescriptionList orientation="vertical" className="grid-cols-2">
      {(['official', 'observed', 'missing', 'unexpected'] as const).map(field => <DescriptionItem key={field}>
        <DescriptionTerm>{t.counts[field]}</DescriptionTerm>
        <DescriptionDetails>{counts[field]}</DescriptionDetails>
      </DescriptionItem>)}
    </DescriptionList>}
    <p>{t.hostedIntro}</p>
    <ul className="list-disc space-y-1 ps-5">{summary.requiredHostedArtifacts.map(artifact => <li key={artifact}>{t.hosted[artifact]}</li>)}</ul>
  </section>;
}
