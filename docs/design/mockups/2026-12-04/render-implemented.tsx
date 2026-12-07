import { readFile } from 'node:fs/promises';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildProcurementChains, toChainPage, type WatchView, type WatchViewItem } from '../../../../src/procurement/chain';
import type { PublicProcurementChain } from '../../../../src/procurement/public';
import { toPublicPageComponents } from '../../../../src/procurement/view';
import { toProcurementRecordView } from '../../../../src/procurement/record-view';
import { normalizeForSearch } from '../../../../src/text';
import { ProcurementRecordPage } from '../../../../services/home/app/procurement-chain';
import { ProcurementWatchPage } from '../../../../services/home/app/workspace-procurement';

type Lang = 'en' | 'fr';

function must<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null) throw new Error(`${what} missing`);
  return value;
}

const fixture = JSON.parse(await readFile(new URL('../../../../test/fixtures/procurement/dnd-chain-input.json', import.meta.url), 'utf8'));
const key = (value: string | null | undefined) => value ? normalizeForSearch(value).replace(/[^a-z0-9]+/g, ' ').trim() : '';
const index = new Map<string, { id: string; nameEn: string; nameFr: string | null }>();
for (const org of fixture.organizations as Array<{ id: string; nameEn: string; nameFr: string | null; names: string[] }>) {
  const identity = { id: org.id, nameEn: org.nameEn, nameFr: org.nameFr };
  for (const name of [org.nameEn, org.nameFr, ...org.names]) if (name) index.set(key(name), identity);
}
const resolver = (name: { en: string | null; fr: string | null }) => index.get(key(name.en)) ?? index.get(key(name.fr)) ?? null;
const chains = buildProcurementChains(fixture, { asOf: '2026-12-04T23:59:59Z', resolver });

const chain = chains.find(item => item.chainId === 'pchain:w8486-270882a');
if (!chain) throw new Error('fixture chain missing');
const page = toChainPage(chain);
const components = toPublicPageComponents(chain);
const publicData: PublicProcurementChain & { lang: Lang } = {
  page, ...components, access: page.access, lang: 'en',
};

const chainEn = toProcurementRecordView(publicData);
const chainFr = toProcurementRecordView({ ...publicData, lang: 'fr' });

const baseItem = (id: string, titleEn: string, titleFr: string, changedAt: string, unread: boolean): WatchViewItem => {
  const source = must(chains.find(item => item.chainId === id), 'watch chain');
  const sourcePage = toChainPage(source);
  const citation = must(sourcePage.citations[0], 'watch citation');
  return {
    chainId: id,
    title: { en: titleEn, fr: titleFr },
    event: 'changed',
    changedAt,
    unread,
    action: {
      ...sourcePage.actionVerdict,
      verdict: 'yes',
      action: 'bid',
      deadlineKind: 'closing',
      deadline: '2026-12-19T14:00:00',
      daysLeft: 15,
      label: {
        en: 'Yes — closes 19 Dec 2026. 15 days left.',
        fr: 'Oui — clôture le 19 déc. 2026. 15 jours restants.',
      },
      caveats: [],
    },
    citation,
    url: `/en/record/${encodeURIComponent(id)}`,
  };
};

const watchItems: WatchViewItem[] = [
  baseItem('pchain:w8486-270882a', 'Cloth, Coated, Nylon/Polyurethane — Re-Tender', 'Tissu enduit de nylon/polyuréthane — nouvel appel', '2026-11-28', true),
  baseItem('pchain:w0107-275641', 'Commercial-grade Equipment Sanitizer Cabinet', 'Armoire de désinfection de qualité commerciale', '2026-11-21', true),
  {
    chainId: 'pchain:ws5658494076',
    title: { en: 'W6399-25LV05 ACAN High-Speed X-Ray System', fr: 'W6399-25LV05 PAC — système de radiographie à grande vitesse' },
    event: 'awarded', changedAt: '2026-11-18', unread: true,
    action: { ...toChainPage(must(chains.find(item => item.chainId === 'pchain:ws5658494076'), 'xray chain')).actionVerdict },
    citation: must(toChainPage(must(chains.find(item => item.chainId === 'pchain:ws5658494076'), 'xray chain')).citations[0], 'xray citation'),
    url: '/en/record/pchain%3Aws5658494076',
  },
  {
    chainId: 'pchain:w6369-26-x006',
    title: { en: 'Photographic Printer', fr: 'Imprimante photographique' },
    event: 'changed', changedAt: '2026-11-14', unread: false,
    action: { ...toChainPage(must(chains.find(item => item.chainId === 'pchain:w6369-26-x006'), 'printer chain')).actionVerdict, verdict: 'no', daysLeft: null },
    citation: must(toChainPage(must(chains.find(item => item.chainId === 'pchain:w6369-26-x006'), 'printer chain')).citations[0], 'printer citation'),
    url: '/en/record/pchain%3Aw6369-26-x006',
  },
  {
    chainId: 'pchain:w8486-259804-b',
    title: { en: 'Assorted Webbings', fr: 'Sangles assorties' },
    event: 'awarded', changedAt: '2026-11-12', unread: false,
    action: { ...toChainPage(must(chains.find(item => item.chainId === 'pchain:w8486-259804-b'), 'webbings chain')).actionVerdict, verdict: 'no', daysLeft: null },
    citation: must(toChainPage(must(chains.find(item => item.chainId === 'pchain:w8486-259804-b'), 'webbings chain')).citations[0], 'webbings citation'),
    url: '/en/record/pchain%3Aw8486-259804-b',
  },
];

const watch: WatchView = {
  contract: 'civicsignal.procurement.watch.v1',
  access: 'gated',
  defaultHome: true,
  scope: 'pursuit',
  organizationId: 'org:dnd',
  since: '2026-12-01T09:12:00Z',
  reviewedAt: '2026-12-01T09:12:00Z',
  unreadCount: watchItems.filter(item => item.unread).length,
  items: watchItems,
  counts: { new: 2, changed: 2, awarded: 1 },
};

const shell = `<header class="harness-shell">
  <div class="harness-shell-inner">
    <a class="harness-brand" href="#"><span class="harness-mark" aria-hidden="true"><i></i><i></i><i></i></span>CivicSignal</a>
    <nav class="harness-nav"><a href="#" aria-current="page">Procurement</a><a href="#">Watchlist</a><a href="#">API docs</a></nav>
    <div class="harness-actions"><a href="#">EN | FR</a><a href="#">Sign in</a></div>
  </div>
</header>`;

const tokens = `:root{--aqua:#85ced1;--aqua-pale:#e7f4f4;--surface:#f6f6f6;--background:#fcfcfc;--foreground:#1e2427;--card:#fff;--primary:#0f555a;--primary-foreground:#fff;--muted:#edf0f0;--muted-foreground:#5a6060;--border:#e5e6e6;--input:#8b9191;--ring:#1e8a91;--ui-success-text:#145c3b;--ui-warning-text:#754508;--ui-destructive-text:#9f2027;--style-font-sans:'Noto Sans',ui-sans-serif,system-ui,-apple-system,sans-serif;--style-font-heading:'Instrument Sans','Noto Sans',ui-sans-serif,system-ui,sans-serif;--style-font-mono:'Noto Sans Mono',ui-monospace,SFMono-Regular,Menlo,monospace;}
*{box-sizing:border-box}body{margin:0;background:var(--background);color:var(--foreground);font:400 13px/1.55 var(--style-font-sans);-webkit-font-smoothing:antialiased}.visually-hidden{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}:focus-visible{outline:2px solid var(--ring);outline-offset:2px}.harness-shell{background:var(--surface);border-bottom:1px solid var(--border)}.harness-shell-inner{display:flex;align-items:center;gap:28px;max-width:1180px;margin:0 auto;padding:0 clamp(16px,4vw,32px);min-height:56px}.harness-brand{display:inline-flex;align-items:center;gap:9px;color:var(--foreground);text-decoration:none;font:800 16px/1 var(--style-font-heading);letter-spacing:-.035em}.harness-mark{display:grid;width:27px;aspect-ratio:1;place-content:center;gap:2px;background:var(--aqua)}.harness-mark i{display:block;height:2px;width:17px;background:var(--foreground);transform:skewY(-17deg)}.harness-mark i:first-child{width:8px;justify-self:end}.harness-mark i:nth-child(2){width:12px;justify-self:center}.harness-nav{display:flex;gap:22px}.harness-nav a{display:inline-flex;align-items:center;min-height:44px;color:var(--muted-foreground);font-size:13px;font-weight:500;text-decoration:none}.harness-nav a[aria-current=page]{color:var(--foreground);font-weight:650}.harness-actions{display:flex;gap:10px;margin-left:auto}.harness-actions a{display:inline-flex;align-items:center;min-height:44px;color:var(--foreground);font-size:12px;font-weight:650;text-decoration:none;white-space:nowrap}@media (max-width:767px){.harness-shell-inner{min-height:52px;gap:10px}.harness-nav{display:none}.harness-brand{font-size:15px}.harness-mark{width:24px}.harness-actions{margin-left:auto}.harness-actions a{padding-inline:4px}}`;

const css = await readFile(new URL('../../../../services/home/app/procurement.css', import.meta.url), 'utf8');
const out = { css: tokens + css };
await write('chain-implemented.html', shell, renderToStaticMarkup(<ProcurementRecordPage view={chainEn} />), out.css, 'en');
await write('chain-implemented-fr.html', shell, renderToStaticMarkup(<ProcurementRecordPage view={chainFr} />), out.css, 'fr');
await write('watch-implemented.html', shell, renderToStaticMarkup(<ProcurementWatchPage view={watch} lang="en" workspaceId="demo" returnTo={null} scope="pursuit" />), out.css, 'en');
await write('watch-implemented-fr.html', shell, renderToStaticMarkup(<ProcurementWatchPage view={watch} lang="fr" workspaceId="demo" returnTo={null} scope="pursuit" />), out.css, 'fr');

async function write(name: string, shellHtml: string, body: string, cssText: string, lang: Lang) {
  const localizedShell = lang === 'fr'
    ? shellHtml
      .replace('>Procurement<', '>Approvisionnement<')
      .replace('>Watchlist<', '>Liste de veille<')
      .replace('>API docs<', '>Documentation API<')
      .replace('>Sign in<', '>Se connecter<')
    : shellHtml;
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@500;600;700&family=Noto+Sans:wght@400;500;600;700&family=Noto+Sans+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>${cssText}</style></head><body>${localizedShell}${body}</body></html>`;
  await Bun.write(new URL(`./${name}`, import.meta.url), html);
  process.stdout.write(`${name} ${html.length}\n`);
}