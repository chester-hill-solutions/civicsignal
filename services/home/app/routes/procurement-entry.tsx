import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { CivicSignalShell, languageFromParams } from '../root';
import { loadProcurementEntry } from './procurement-entry.server';
import type { Route } from './+types/procurement-entry';

const copy = {
  en: {
    title: 'Procurement',
    description: 'Look up a federal procurement notice by its solicitation number.',
    label: 'Solicitation number', placeholder: 'e.g. W0107-275641', submit: 'Look up',
    notFound: (query: string) => `No notice matches solicitation number “${query}”.`,
  },
  fr: {
    title: 'Approvisionnement',
    description: 'Recherchez un avis d’approvisionnement fédéral par son numéro de sollicitation.',
    label: 'Numéro de sollicitation', placeholder: 'p. ex. W0107-275641', submit: 'Rechercher',
    notFound: (query: string) => `Aucun avis ne correspond au numéro de sollicitation « ${query} ».`,
  },
} as const;

export async function loader(args: Route.LoaderArgs) {
  return loadProcurementEntry(args);
}

export function meta({ location }: Route.MetaArgs) {
  const french = languageFromParams(new URLSearchParams(location.search)) === 'fr';
  return [{ title: `${french ? 'Approvisionnement' : 'Procurement'} · CivicSignal` }];
}

export default function ProcurementEntry({ loaderData }: Route.ComponentProps) {
  const { lang, query, notFound } = loaderData;
  const t = copy[lang];
  return <CivicSignalShell>
    <section className="auth-panel" aria-labelledby="procurement-lookup-title">
      <h1 id="procurement-lookup-title">{t.title}</h1>
      <p>{t.description}</p>
      <form method="get">
        {lang === 'fr' && <input type="hidden" name="lang" value="fr" />}
        <label htmlFor="solicitation">{t.label}
          <Input id="solicitation" name="solicitation" defaultValue={query} placeholder={t.placeholder} size="touch" />
        </label>
        <Button type="submit" size="touch">{t.submit}</Button>
      </form>
      {notFound && <p role="alert">{t.notFound(query)}</p>}
    </section>
  </CivicSignalShell>;
}
