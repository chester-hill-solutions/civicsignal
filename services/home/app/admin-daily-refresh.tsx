import type { AdminDailyRefresh, AdminDailySource } from '../../../src/admin/daily-refresh';
import { DescriptionDetails, DescriptionItem, DescriptionList, DescriptionTerm } from '../components/ui/description-list';
import { StatusBadge, type StatusTone } from '../components/ui/status-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table';

const copy = {
  en: {
    title: 'Combined daily refresh', staging: 'Staging · Daily at 15:15 UTC', report: 'Latest retained report',
    noReport: 'No daily report was retained in the last seven days.', unavailable: 'Daily report unavailable.',
    source: 'Source or phase', outcome: 'Latest outcome', data: 'Data observed', notes: 'Details', retained: 'Last-good data retained',
    published: 'Published', degraded: 'Degraded', failed: 'Failed', 'timed-out': 'Timed out', unknown: 'Unknown', complete: 'Complete',
    consultations: 'Consultations catalogue', outcomes: 'Consultation outcomes (REG-05)', nserc: 'NSERC funding', esdc: 'ESDC funding', house: 'House committee calls',
    editions: 'verified editions', failedChecks: 'unresolved checks', verification: 'Serving checks',
    passed: 'passed', checksFailed: 'failed', skipped: 'skipped', noVerification: 'Serving verification unavailable',
  },
  fr: {
    title: 'Actualisation quotidienne combinée', staging: 'Préproduction · Tous les jours à 15 h 15 UTC', report: 'Dernier rapport conservé',
    noReport: 'Aucun rapport quotidien conservé au cours des sept derniers jours.', unavailable: 'Rapport quotidien indisponible.',
    source: 'Source ou phase', outcome: 'Dernier résultat', data: 'Données observées', notes: 'Détails', retained: 'Dernières données vérifiées conservées',
    published: 'Publié', degraded: 'Dégradé', failed: 'Échec', 'timed-out': 'Délai dépassé', unknown: 'Inconnu', complete: 'Terminé',
    consultations: 'Catalogue des consultations', outcomes: 'Résultats des consultations (REG-05)', nserc: 'Financement du CRSNG', esdc: 'Financement d’EDSC', house: 'Appels des comités de la Chambre',
    editions: 'éditions vérifiées', failedChecks: 'vérifications non résolues', verification: 'Vérifications de la diffusion',
    passed: 'réussies', checksFailed: 'échouées', skipped: 'omises', noVerification: 'Vérification de la diffusion indisponible',
  },
};

type Language = keyof typeof copy;
const tones: Record<AdminDailySource['status'] | 'complete', StatusTone> = {
  published: 'ok', complete: 'ok', degraded: 'warn', failed: 'danger', 'timed-out': 'warn', unknown: 'muted',
};

function dailySourceDetails(row: AdminDailySource, t: typeof copy[Language]) {
  if (!row.publisherStatus && !row.retained && row.editions === undefined) return null;
  return <>
    {row.publisherStatus && <span>HTTP {row.publisherStatus}</span>}
    {row.retained && <p>{t.retained}</p>}
    {row.editions !== undefined && <p>{row.editions} {t.editions} · {row.failedChecks} {t.failedChecks}</p>}
  </>;
}

export function AdminDailyRefreshPanel({ run, language, time }: {
  run: AdminDailyRefresh; language: Language; time: (value: string | null) => React.ReactNode;
}) {
  const t = copy[language];
  return (
    <section className="pipeline-runs" aria-labelledby="daily-refresh-title">
      <header className="runs-heading">
        <div><h2 id="daily-refresh-title">{t.title}</h2><p>{t.staging}</p></div>
        {run.state === 'available' && <StatusBadge tone={tones[run.status]}>{t[run.status]}</StatusBadge>}
      </header>
      {run.state === 'available' ? <div className="daily-panel">
        <div className="daily-summary">
          <p>{t.report} {time(run.occurredAt)} <code>{run.instanceId}</code></p>
          <p>{run.verification ? <>{t.verification} · {run.verification.passed} {t.passed} · {run.verification.failed} {t.checksFailed} · {run.verification.skipped} {t.skipped}</> : t.noVerification}</p>
        </div>
        <Table className="runs-table" aria-labelledby="daily-refresh-title">
          <TableHeader><TableRow><TableHead scope="col">{t.source}</TableHead><TableHead scope="col">{t.outcome}</TableHead><TableHead scope="col">{t.data}</TableHead><TableHead scope="col">{t.notes}</TableHead></TableRow></TableHeader>
          <TableBody>{run.sources.map(row => <TableRow key={row.source}>
            <TableHead scope="row">{t[row.source]}</TableHead>
            <TableCell><StatusBadge tone={tones[row.status]}>{t[row.status]}</StatusBadge></TableCell>
            <TableCell>{time(row.observedAt)}</TableCell>
            <TableCell>{dailySourceDetails(row, t)}</TableCell>
          </TableRow>)}</TableBody>
        </Table>
        <ul className="daily-source-list" role="list">
          {run.sources.map(row => {
            const details = dailySourceDetails(row, t);
            return <li key={row.source} className="daily-source">
              <h3>{t[row.source]}</h3>
              <DescriptionList orientation="horizontal">
                <DescriptionItem>
                  <DescriptionTerm>{t.outcome}</DescriptionTerm>
                  <DescriptionDetails><StatusBadge tone={tones[row.status]}>{t[row.status]}</StatusBadge></DescriptionDetails>
                </DescriptionItem>
                <DescriptionItem>
                  <DescriptionTerm>{t.data}</DescriptionTerm>
                  <DescriptionDetails>{time(row.observedAt)}</DescriptionDetails>
                </DescriptionItem>
                {details && <DescriptionItem>
                  <DescriptionTerm>{t.notes}</DescriptionTerm>
                  <DescriptionDetails>{details}</DescriptionDetails>
                </DescriptionItem>}
              </DescriptionList>
            </li>;
          })}
        </ul>
      </div> : <p className="daily-panel daily-summary">{run.state === 'unavailable' ? t.unavailable : t.noReport}</p>}
    </section>
  );
}
