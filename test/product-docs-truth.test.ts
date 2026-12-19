import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { productSurface, type DocsProductSurface } from '../services/home/app/api-docs-content';

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const docsSource = source('services/home/app/routes/docs.tsx');
const contentSource = source('services/home/app/api-docs-content.ts');
const cssSource = source('services/home/app/api-docs.css');
const journeys = source('docs/product/monitoring/JOURNEYS.md');
const friction = source('docs/product/monitoring/FRICTION.md');
const experience = source('docs/product/monitoring/EXPERIENCE.md');
const licenceRegister = source('docs/LICENCE-REGISTER.md');

function surfaceText(surface: DocsProductSurface): string {
  return [surface.heading, surface.intro, surface.boundariesHeading,
    ...surface.topics.flatMap(topic => [topic.heading, topic.body]),
    ...surface.boundaries].join('\n');
}

function assertParity(en: DocsProductSurface, fr: DocsProductSurface) {
  expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
  expect(fr.topics).toHaveLength(en.topics.length);
  expect(fr.boundaries).toHaveLength(en.boundaries.length);
  for (const [index, topic] of en.topics.entries()) {
    const frenchTopic = fr.topics[index];
    expect(frenchTopic).toBeDefined();
    if (!frenchTopic) continue;
    expect(Object.keys(frenchTopic).sort()).toEqual(Object.keys(topic).sort());
    expect(topic.heading.trim().length).toBeGreaterThan(0);
    expect(topic.body.trim().length).toBeGreaterThan(0);
    expect(frenchTopic.heading.trim().length).toBeGreaterThan(0);
    expect(frenchTopic.body.trim().length).toBeGreaterThan(0);
    expect(frenchTopic.body).not.toBe(topic.body);
  }
  for (const boundary of [...en.boundaries, ...fr.boundaries]) {
    expect(boundary.trim().length).toBeGreaterThan(0);
  }
  expect(fr.heading).not.toBe(en.heading);
  expect(fr.intro).not.toBe(en.intro);
  expect(fr.boundariesHeading).not.toBe(en.boundariesHeading);
  expect(new Set(en.topics.map(topic => topic.heading)).size).toBe(en.topics.length);
  expect(new Set(fr.topics.map(topic => topic.heading)).size).toBe(fr.topics.length);
}

function expectRouteSetupFacts(language: 'en' | 'fr', text: string) {
  for (const route of ['/workspaces/:workspaceId', '?lang=fr', '/:lang/record/:chainId',
    '/:lang/brief/:briefId', '/:lang/parlvu/:sessionId', '/procurement', '/sign-in?continue=...', '/docs']) {
    expect(text, route).toContain(route);
  }
  expect(text).toMatch(language === 'en'
    ? /not a `\/:lang\/workspaces\/\.\.\.` prefix/
    : /et non un préfixe `\/:lang\/workspaces\/\.\.\.`/);
  expect(text).toMatch(language === 'en' ? /exactly one readable workspace/i : /exactement un espace de travail lisible/i);
  expect(text).toMatch(language === 'en' ? /several or zero readable workspaces/i : /plusieurs espaces lisibles ou aucun/i);
  expect(text).toMatch(/continue/);
  expect(text).toMatch(language === 'en' ? /admin route/i : /route d’administration/i);
  expect(text).toMatch(language === 'en' ? /fragment/i : /fragment d’URL/i);
  expect(text).toMatch(language === 'en' ? /autosaves a draft/i : /enregistre automatiquement un brouillon/i);
  expect(text).toMatch(language === 'en' ? /explicit Save and review\/Confirm/i : /enregistrement explicite et la vérification puis la confirmation/i);
  expect(text).toMatch(language === 'en' ? /resumed or discarded/i : /repris ou supprimés/i);
}

function expectFeedFacts(language: 'en' | 'fr', text: string) {
  expect(text).toMatch(language === 'en' ? /why each row matched/i : /pourquoi chaque ligne correspond/i);
  expect(text).toMatch(language === 'en' ? /proof-gated Save to file \/ Add to brief/i : /Enregistrer dans le dossier \/ Ajouter à la note seulement lorsqu’une preuve serveur existe/i);
  expect(text).toMatch(language === 'en' ? /reader in place/i : /lecteur sur place/i);
  for (const bound of ['12', '60', '20']) expect(text, bound).toContain(bound);
  expect(text).toMatch(language === 'en' ? /not an all-clear/i : /pas une confirmation d’absence de changements/i);
}

function expectFeedRemediationFacts(language: 'en' | 'fr', text: string) {
  expect(text).toMatch(language === 'en'
    ? /newest source-reported date first/i
    : /du plus récent au plus ancien selon la date déclarée par la source/i);
  expect(text).toMatch(language === 'en'
    ? /No stored pipeline or check timestamp exists or is invented/i
    : /Aucun horodatage de pipeline ou de vérification n’est stocké ni inventé/i);
  expect(text).toMatch(language === 'en'
    ? /per-file eligible rows sort before the 50-row file selection, combined rows sort before the global 60-row cap and truncation, and API worker source budgets sort groups date-first/i
    : /lignes admissibles par dossier sont triées avant la sélection de 50 lignes par dossier, les lignes combinées sont triées avant le plafond global de 60 lignes et la troncature, et les budgets de sources du travailleur API trient aussi les groupes par date/i);
  expect(text).toMatch(language === 'en'
    ? /flattened card is one container/i
    : /carte aplatie forme un seul conteneur/i);
  expect(text).toMatch(language === 'en' ? /More details disclosure/i : /panneau Plus de détails/i);
  expect(text).toMatch(language === 'en' ? /one primary action per card/i : /une seule action principale par carte/i);
  expect(text).toMatch(language === 'en'
    ? /Newest first · source-reported date/i
    : /Plus récent d’abord · date déclarée par la source/i);
  expect(text).toMatch(language === 'en'
    ? /keyboard\/focus\/ARIA, 44px targets and 320px layout are preserved/i
    : /navigation clavier\/focus\/ARIA, cibles de 44 px et mise en page à 320 px sont préservés/i);
}
function expectFeedReductionFacts(language: 'en' | 'fr', text: string) {
  expect(text).toMatch(language === 'en'
    ? /compact plain header shows the stream counts and last check without a tinted hero card or stat pills/i
    : /en-tête simple et compact affiche les compteurs du fil et la dernière vérification, sans carte d’accroche teintée ni pastilles de statistiques/i);
  expect(text).toMatch(language === 'en'
    ? /no source-family quick chips or source icons above the stream/i
    : /aucune puce rapide ni icône de source n’est affichée au-dessus du fil/i);
  expect(text).toMatch(language === 'en'
    ? /compact Filters disclosure retains every existing filter, including source, language, file, flag, saved\/tracked and date filters/i
    : /panneau compact Filtres conserve tous les filtres existants, y compris la source, la langue, le dossier, le drapeau, les éléments enregistrés\/suivis et les dates/i);
  expect(text).toMatch(language === 'en'
    ? /stream is one flat divider-separated list\. Below it, quiet footer sections separated by flat dividers hold the files list/i
    : /fil est une liste plate séparée par des filets\. Sous celui-ci, des sections de pied de page discrètes séparées par des filets plats contiennent la liste des dossiers/i);
  expect(text).toMatch(language === 'en'
    ? /there is no right-hand Your files rail/i
    : /il n’y a pas de rail Vos dossiers à droite/i);
  expect(text).toMatch(language === 'en'
    ? /footer with that secondary coverage section/i
    : /pied de page avec cette section secondaire de couverture/i);
  expect(text).toMatch(language === 'en'
    ? /exceptional partial, failed or preview-unavailable states appear inline next to the affected files/i
    : /états exceptionnels partiels, en échec ou d’aperçu indisponible apparaissent en ligne à côté des dossiers concernés/i);
  expect(text).toMatch(language === 'en'
    ? /More details disclosure for additional metadata, attribution and the Copy citation action/i
    : /panneau Plus de détails pour les métadonnées additionnelles, l’attribution et l’action Copier la référence/i);
}
function expectFeedResilienceFacts(language: 'en' | 'fr', text: string) {
  expect(text).toMatch(language === 'en'
    ? /one bounded retry \(at most two attempts total\)[^.]*not for other non-200 statuses or malformed 200 responses/i
    : /un seul nouvel essai borné \(au plus deux tentatives au total\)[^.]*pas pour les autres statuts non-200 ni les réponses 200 malformées/i);
  expect(text).toMatch(language === 'en'
    ? /explicit failed coverage and no available coverage remains a definitive `failed`/i
    : /couverture explicitement en échec et aucune couverture disponible demeure un `failed` définitif/i);
  expect(text).toMatch(language === 'en'
    ? /prior durable outcome and last success[^.]*Preview unavailable — last check/i
    : /issue durable antérieure et la dernière réussite[^.]*Aperçu indisponible — dernière vérification/i);
  expect(text).toMatch(language === 'en'
    ? /only a definitive parsed response writes outcome and last-success/i
    : /seule une réponse analysée définitive écrit l’issue et la dernière réussite/i);
  expect(text).toContain('previewUnavailable');
  expect(text).toMatch(language === 'en'
    ? /legacy hosted `outcome=failed` rows from earlier transient failures are not bulk-reset/i
    : /lignes hébergées héritées `outcome=failed` issues d’anciens échecs transitoires ne sont pas réinitialisées en masse/i);
  expect(text).toMatch(language === 'en' ? /requires no migration/i : /n’exige aucune migration/i);
  expect(text).toMatch(language === 'en'
    ? /keyboard\/focus\/ARIA, 44px targets and 320px layout are preserved/i
    : /navigation clavier\/focus\/ARIA, cibles de 44 px et mise en page à 320 px sont préservés/i);
}

function expectS9CoverageFacts(language: 'en' | 'fr', text: string) {
  expect(text).toContain('languages.en');
  expect(text).toContain('languages.fr');
  for (const state of ['checked', 'partial', 'failed', 'unavailable', 'not-checked', 'not-configured', 'not-connected', 'not-retained', 'unknown']) {
    expect(text, state).toContain(state);
  }
  expect(text).toMatch(language === 'en' ? /closed structured reason codes/i : /codes de motif structurés fermés/i);
  expect(text).toMatch(language === 'en' ? /no raw operator prose/i : /sans texte libre d’opérateur/i);
  expect(text).toMatch(language === 'en'
    ? /only when the API producer explicitly reports that source and language as covered or checked/i
    : /que lorsque le producteur d’API déclare explicitement que cette source et cette langue sont couvertes ou vérifiées/i);
  expect(text).toMatch(language === 'en'
    ? /every other state stops an all-clear/i
    : /tout autre état empêche une confirmation d’absence de changements/i);
  expect(text).toMatch(language === 'en'
    ? /aggregate source state is never copied into language cells/i
    : /l’état agrégé d’une source n’est jamais recopié dans les cellules par langue/i);
  expect(text).toMatch(/producer-language-not-reported/);
  expect(text).toMatch(language === 'en'
    ? /cannot distinguish languages[^.]*committees, Hansard/i
    : /incapables de distinguer les langues[^.]*comités, Hansard/i);
  expect(text).toMatch(language === 'en'
    ? /bounded or metadata-only producers[^.]*bills, funding, consultations, Gazette/i
    : /producteurs bornés ou limités aux métadonnées[^.]*projets de loi, financement, consultations, Gazette/i);
  expect(text).toMatch(language === 'en'
    ? /local evidence and note cells and unconnected publication or written-question cells/i
    : /cellules de preuve locale et de note ainsi que les cellules non connectées des publications ou questions écrites/i);
  expect(text).toMatch(language === 'en'
    ? /per-file live-preview and observation layer from the feed coverage response/i
    : /couche d’aperçu en direct et d’observation par dossier issue de la réponse de couverture du fil/i);
  expect(text).toMatch(language === 'en'
    ? /durable Gazette lane checks remain in the existing Inbox and Watchlist surfaces and are not merged/i
    : /vérifications durables des voies de la Gazette restent dans les surfaces existantes de la boîte de réception et de la liste de suivi et ne sont pas fusionnées/i);
  expect(text).toMatch(language === 'en'
    ? /No durable per-language snapshot, migration or backfill exists/i
    : /Aucun instantané durable par langue, aucune migration et aucun rattrapage n’existent/i);
  expect(text).toMatch(language === 'en'
    ? /workspace cross-file rollup uses conservative mixed truth rather than strongest-state-only/i
    : /cumul inter-dossiers de l’espace de travail utilise une vérité conservatrice mitigée plutôt que le seul état le plus fort/i);
  expect(text).toMatch(language === 'en'
    ? /localizes state labels and reason codes in English and French and renders accessible source × language tables in the file Feed and cross-file Feed coverage sections/i
    : /localise les libellés d’état et les codes de motif en anglais et en français et affiche des tableaux accessibles source × langue dans les sections de couverture du fil du dossier et du fil inter-dossiers/i);
  for (const bound of ['12', '60', '20']) expect(text, bound).toContain(bound);
  expect(text).toMatch(language === 'en'
    ? /S9 Stage 1 is additive live-preview API and UI only/i
    : /phase 1 S9 est uniquement un ajout d’aperçu en direct d’API et d’interface/i);
  expect(text).toMatch(language === 'en'
    ? /S9 Stage 2 persistence[^.]*is not built and remains deferred/i
    : /phase 2 S9[^.]*n’est pas construite et reste reportée/i);
  expect(text).toMatch(language === 'en'
    ? /No source-rights expansion is claimed/i
    : /Aucune extension des droits sur les sources n’est revendiquée/i);
}

function expectDeferredCoverageBoundaries(language: 'en' | 'fr', text: string) {
  expect(text).toMatch(language === 'en' ? /S4 proof expansion/i : /preuves S4/i);
  expect(text).toMatch(language === 'en' ? /S9 source×language coverage matrix/i : /matrice de couverture source × langue/i);
  expect(text).toContain('S9');
  expect(text).toMatch(language === 'en'
    ? /S4 proof expansion[^.]*is not built and remains deferred/i
    : /preuves S4[^.]*n’est pas construite et reste reportée/i);
  expect(text).toMatch(language === 'en'
    ? /S9 Stage 2[^.]*is not built and remains deferred/i
    : /phase 2 S9[^.]*n’est pas construite et reste reportée/i);
}

function expectProcurementAndClipFacts(language: 'en' | 'fr', text: string) {
  expect(text).toMatch(language === 'en' ? /Find a chain/i : /Trouver une chaîne/i);
  expect(text).toContain('from');
  expect(text).toContain('private, no-store');
  expect(text).toMatch(language === 'en' ? /publicly cached/i : /en cache public/i);
  expect(text).toMatch(language === 'en' ? /searches and paginates all published chains/i : /recherche et pagine côté serveur toutes les chaînes publiées/i);
  expect(text).toMatch(language === 'en' ? /watched and added chains/i : /chaînes suivies et ajoutées/i);
  expect(text).toMatch(language === 'en' ? /hidden selections/i : /sélections masquées/i);
  expect(text).toMatch(language === 'en' ? /3–10 chains/i : /3 à 10 chaînes/i);
  expect(text).toMatch(language === 'en' ? /observation-dated/i : /datée selon l’observation/i);
  expect(text).toContain('cite-clip-to-brief');
  expect(text).toMatch(language === 'en' ? /Cite this clip/i : /Citer cet extrait/i);
  expect(text).toMatch(language === 'en' ? /no rights or excerpt expansion/i : /sans étendre les droits ni les extraits/i);
}

function expectM05InboxFacts(language: 'en' | 'fr', text: string) {
  expect(text).toMatch(language === 'en' ? /M05 Stage 1/i : /M05 phase 1/i);
  expect(text).toMatch(language === 'en'
    ? /durable, cursor-paged cross-file Inbox/i
    : /boîte de réception inter-dossiers durable et paginée par curseur/i);
  expect(text).toContain('policy_file_event');
  expect(text).toContain('policy_file_event_read_receipt');
  expect(text).toMatch(language === 'en' ? /default page size 20 \(max 50\)/i : /par défaut 20 \(max 50\)/i);
  expect(text).toMatch(language === 'en'
    ? /newest-first keyset cursor bound to the workspace/i
    : /curseur keyset du plus récent au plus ancien lié à l’espace de travail/i);
  expect(text).toMatch(language === 'en' ? /URL-backed page state/i : /état de page porté par l’URL/i);
  expect(text).toMatch(language === 'en'
    ? /exact unread totals and per-file counts across pages/i
    : /totaux exacts des éléments non lus et par dossier sur toutes les pages/i);
  expect(text).toMatch(language === 'en'
    ? /Paging writes no read receipts and marks nothing read/i
    : /La pagination n’écrit aucun accusé de lecture et ne marque rien comme lu/i);
  expect(text).toMatch(language === 'en' ? /Mark shown read/i : /Mark shown read/i);
  expect(text).toMatch(language === 'en'
    ? /personal Mark shown read action over the exact captured visible set/i
    : /action personnelle Mark shown read sur l’ensemble visible exact capturé/i);
  expect(text).toMatch(language === 'en'
    ? /names the exact shown count/i
    : /indique le nombre exact affiché/i);
  expect(text).toMatch(language === 'en'
    ? /submits the exact shown event identities and positions for the current page \(max 50\)/i
    : /transmet les identités et positions exactes des événements affichés pour la page courante \(max 50\)/i);
  expect(text).toMatch(language === 'en'
    ? /server validates them against readable files and events before storing a server-time captured review snapshot/i
    : /serveur les valide par rapport aux dossiers et événements lisibles avant d’enregistrer un instantané d’examen capturé à l’heure serveur/i);
  expect(text).toMatch(language === 'en'
    ? /events arriving afterward or not shown stay unread/i
    : /les événements arrivés après ou non affichés restent non lus/i);
  expect(text).toMatch(language === 'en'
    ? /Filtered, partial or cursor pages never imply a whole-file clear/i
    : /Les pages filtrées, partielles ou à curseur n’impliquent jamais un effacement du dossier entier/i);
  expect(text).toMatch(language === 'en' ? /no whole-file clear-all is offered/i : /aucun effacement complet n’est proposé/i);
  expect(text).toMatch(language === 'en'
    ? /Undo restores those reviewed changes to unread for that member unless covered by an earlier permanent legacy read receipt/i
    : /Annuler rétablit ces modifications examinées comme non lues pour ce membre, sauf si un accusé de lecture hérité permanent antérieur les couvre/i);
  expect(text).toMatch(language === 'en'
    ? /One member’s review never clears another member’s Inbox/i
    : /L’examen d’un membre n’efface jamais la boîte de réception d’un autre membre/i);
  expect(text).toMatch(language === 'en'
    ? /personal unread\/review remains separate from shared assignment, backup, due and resolve workflow \(migration 0028\)/i
    : /l’état non lu\/examiné personnel reste distinct du flux de travail partagé d’attribution, de suppléant, d’échéance et de résolution \(migration 0028\)/i);
  expect(text).toMatch(language === 'en' ? /no shared Reviewed baseline/i : /aucune référence partagée « Examiné »/i);
  expect(text).toMatch(language === 'en'
    ? /Legacy receipt and file-history mark-page-read behavior is preserved; history readAt and digest preview reflect active review state/i
    : /comportement des accusés hérités et du marquage page-lue de l’historique est conservé; readAt de l’historique et l’aperçu du résumé reflètent l’état d’examen actif/i);
  expect(text).toContain('0030_policy_file_event_review.sql');
  for (const table of ['policy_file_event_read_review', 'policy_file_event_read_review_event', 'policy_file_event_read_review_undo']) {
    expect(text, table).toContain(table);
  }
  expect(text).toMatch(language === 'en'
    ? /append-only policy_file_event_read_review, policy_file_event_read_review_event and policy_file_event_read_review_undo tables; the existing append-only policy_file_event_read_receipt table is untouched/i
    : /tables en ajout seul policy_file_event_read_review, policy_file_event_read_review_event et policy_file_event_read_review_undo; la table existante en ajout seul policy_file_event_read_receipt reste intacte/i);
  expect(text).toMatch(language === 'en'
    ? /Hosted use requires an operator to apply migration 0030 \(plus existing 0028\/0029 status\)/i
    : /L’utilisation hébergée exige qu’un opérateur applique la migration 0030 \(en plus de l’état des migrations 0028\/0029 existantes\)/i);
  expect(text).toMatch(language === 'en'
    ? /without 0030 the Inbox still reads with legacy semantics and reports review actions temporarily unavailable \(reviewAvailable: false\)/i
    : /sans 0030, la boîte de réception reste lisible avec la sémantique héritée et signale les actions d’examen temporairement indisponibles \(reviewAvailable: false\)/i);
  expect(text).toMatch(language === 'en' ? /M05 remains partial/i : /M05 reste partielle/i);
  expect(text).toMatch(language === 'en'
    ? /durable cross-file Feed read, paging and read history are not built/i
    : /lecture, la pagination et l’historique de lecture durables du flux inter-dossiers ne sont pas construits/i);
  expect(text).toMatch(language === 'en'
    ? /cross-file Feed stays a bounded live preview: 12 files, 60 rows, 20 per file/i
    : /flux inter-dossiers reste un aperçu en direct borné : 12 dossiers, 60 lignes, 20 par dossier/i);
  expect(text).toMatch(language === 'en'
    ? /durable source cursors and complete monitoring\/replay guarantees across lanes are not built \(source lanes and observations exist; Gazette manual checks are single-page and always incomplete by construction; other sources remain preview-only\)/i
    : /curseurs sources durables et les garanties complètes de surveillance et de rejeu entre les voies ne sont pas construits \(les voies sources et les observations existent; la vérification manuelle de la Gazette porte sur une seule page et est toujours incomplète par construction; les autres sources restent en aperçu seulement\)/i);
  expect(text).toMatch(language === 'en'
    ? /explicit filtered\/selected-set truth for the Feed is not built/i
    : /vérité explicite sur les ensembles filtrés\/sélectionnés du flux n’est pas construite/i);
  expect(text).toMatch(language === 'en'
    ? /257 matching revisions across three lanes and both languages, interrupt page 3, replay twice, insert an older item, correct one, exact identities with zero lost or duplicated matches, unfinished lanes never complete/i
    : /257 révisions correspondantes sur trois voies et les deux langues, interruption page 3, rejeu deux fois, insertion d’un élément plus ancien, correction d’un élément, identités exactes sans correspondance perdue ni dupliquée, les voies inachevées ne se terminent jamais/i);
  expect(text).toMatch(language === 'en'
    ? /M15 Stage 1 is delivered in this source tree/i
    : /La phase 1 M15 est livrée dans cet arbre source/i);
  expect(text).toMatch(language === 'en'
    ? /all synchronously loaded typed saved evidence families \(statutes, Gazette, committees, Hansard, bills, consultations\/source evidence\)/i
    : /toutes les familles de preuves enregistrées typées chargées de manière synchrone \(lois, Gazette, comités, Hansard, projets de loi, consultations\/preuves sources\)/i);
  expect(text).toMatch(language === 'en'
    ? /one accessible grouped list with source-type and language filters/i
    : /une liste groupée accessible avec filtres par type de source et par langue/i);
  expect(text).toContain('evidenceType');
  expect(text).toContain('evidenceLang');
  expect(text).toContain('replaceState');
  expect(text).toMatch(language === 'en'
    ? /streamed saved clips are embedded as a grouped section inside the same evidence landmark, and notes remain a separate interpretation section/i
    : /extraits enregistrés diffusés sont intégrés comme section groupée dans le même repère de preuves, et les notes restent une section d’interprétation distincte/i);
  expect(text).toMatch(language === 'en'
    ? /Saved state, author, time, revision id and basis, language, official links, attribution and excerpt disclosures are preserved/i
    : /L’état enregistré, l’auteur, l’heure, l’identifiant et la base de révision, la langue, les liens officiels, l’attribution et les divulgations d’extraits sont conservés/i);
  expect(text).toMatch(language === 'en'
    ? /bills and consultations remain metadata-only under D-08 with no invented excerpt or description/i
    : /projets de loi et les consultations restent limités aux métadonnées en vertu de D-08, sans extrait ni description inventés/i);
  expect(text).toMatch(language === 'en'
    ? /statute follow\/unfollow, cite-to-note, cite and prepare-brief actions and proofs are unchanged/i
    : /suivi\/arrêt du suivi des lois existant, les actions citer-vers-note, citer et préparer-une-note ainsi que leurs preuves restent inchangés/i);
  expect(text).toMatch(language === 'en'
    ? /streamed clip loading, unavailable and empty states are preserved/i
    : /états de chargement, d’indisponibilité et de vide des extraits diffusés sont conservés/i);
  expect(text).toMatch(language === 'en' ? /no duplicate store or API is added/i : /aucun magasin ni API en double n’est ajouté/i);
  expect(text).toMatch(language === 'en'
    ? /Filtering is client-side over saved evidence, and clips without transcript excerpts do not match a specific language filter; empty and filtered-empty copy is truthful/i
    : /Le filtrage s’effectue côté client sur les preuves enregistrées, et les extraits sans extrait de transcription ne correspondent pas à un filtre de langue précis; les textes d’état vides et filtrés vides sont exacts/i);
  expect(text).toMatch(language === 'en'
    ? /bounded revision comparison Stage 1 is delivered in this source tree/i
    : /phase 1 bornée de comparaison des révisions est livrée dans cet arbre source/i);
  expect(text).toContain('<del>/<ins>');
  expect(text).toMatch(language === 'en'
    ? /word\/segment-level <del>\/<ins> for changed string values \(bounded LCS; very long strings fall back to a focusable bounded scrollable full value\)/i
    : /au niveau des mots\/segments pour les valeurs de chaîne modifiées \(LCS borné; les chaînes très longues basculent vers la valeur complète défilable bornée et focalisable\)/i);
  expect(text).toMatch(language === 'en'
    ? /field-level path labels and semantic <del>\/<ins> for added, removed or changed non-string values/i
    : /libellés de chemin par champ et des <del>\/<ins> sémantiques pour les valeurs non-chaîne ajoutées, retirées ou modifiées/i);
  expect(text).toMatch(language === 'en'
    ? /tag compared values with source language where known/i
    : /étiquette les valeurs comparées avec la langue source lorsqu’elle est connue/i);
  expect(text).toMatch(language === 'en'
    ? /preserve source, native ID, official citation and revision context/i
    : /préserve la source, l’identifiant natif, la citation officielle et le contexte de révision/i);
  expect(text).toMatch(language === 'en'
    ? /stack responsively side-by-side down to 320px/i
    : /empile de façon réactive le côte à côte jusqu’à 320 px/i);
  expect(text).toMatch(language === 'en'
    ? /When a side is missing, or both sides are null for meaningful event kinds, it shows an explicit comparison unavailable state with the official source link instead of inferring/i
    : /Lorsqu’un côté manque, ou que les deux côtés sont nuls pour des types d’événement significatifs, elle affiche explicitement l’état comparaison indisponible avec le lien vers la source officielle plutôt que d’inférer/i);
  expect(text).toMatch(language === 'en'
    ? /added and published events with both sides null use not available in this event/i
    : /événements ajoutés et publiés avec les deux côtés nuls utilisent « non disponible dans cet événement »/i);
  expect(text).toMatch(language === 'en'
    ? /never infers from payload and makes no legal-effect claims/i
    : /n’infère jamais à partir de la charge utile et ne fait aucune affirmation d’effet juridique/i);
  expect(text).toMatch(language === 'en'
    ? /Full unified timeline and full revision comparison remain bounded \(comparison only where before and after are retained; no full timeline\)/i
    : /La chronologie unifiée complète et la comparaison complète des révisions restent bornées \(comparaison uniquement lorsque l’avant et l’après sont conservés; pas de chronologie complète\)/i);
}

function expectWorkflowAndBoundaryFacts(language: 'en' | 'fr', text: string) {
  expect(text).toContain('0028_policy_file_event_workflow.sql');
  expect(text).toContain('0029_policy_file_consultation_evidence.sql');
  expect(text).toMatch(language === 'en' ? /metadata-only scope/i : /limitées? aux métadonnées/i);
  expect(text).toMatch(language === 'en'
    ? /funding evidence, publications, written questions and other S4 source types remain read-only and deferred/i
    : /financement, les publications, les questions écrites et les autres types de sources S4 restent en lecture seule et reportés/i);
  expect(text).toMatch(language === 'en'
    ? /Descriptions, rationale, target audiences, outcome reports or report links, participation notices, submissions, notice text, excerpts and body text are not emitted/si
    : /descriptions, la raison d’être, le public cible/i);
  expect(text).toMatch(language === 'en' ? /redeploy the API worker and Home/i : /redéploie le travailleur API et Home/i);
  expect(text).toMatch(language === 'en' ? /delivered in this source tree/i : /livrés dans cet arbre source/i);
  expect(text).toMatch(language === 'en' ? /requires an operator to apply migration 0028/i : /exige qu’un opérateur applique la migration 0028/i);
  expect(text).toMatch(language === 'en' ? /Personal unread\/review state remains per-user/i : /L’état non lu\/examiné personnel reste propre à chaque utilisateur/i);
  expect(text).toMatch(language === 'en' ? /append-only/i : /ajout seul/i);
  expect(text).toMatch(language === 'en' ? /Viewers are read-only/i : /Les lecteurs sont en lecture seule/i);
  expect(text).toMatch(language === 'en' ? /membership is shown clearly and preserves history/i : /perte d’appartenance est signalée clairement et l’historique est conservé/i);
  expect(text).toMatch(language === 'en' ? /Digest preview is preview-only/i : /uniquement un aperçu/i);
  expect(text).toMatch(language === 'en' ? /scheduled digest delivery and email sending are not implemented/i : /l’envoi planifié du résumé et l’envoi de courriels ne sont pas implémentés/i);
  expect(text).toMatch(language === 'en' ? /Urgent alerts and notification delivery are not implemented and remain blocked/i : /alertes urgentes et la livraison de notifications ne sont pas implémentées et restent bloquées/i);
  expect(text).toContain('M05');
  for (const code of ['V5.3', 'FIN-15', 'FIN-16']) expect(text, code).toContain(code);
  expect(text).toMatch(language === 'en' ? /No new data or legal-effect claims/i : /Aucune nouvelle affirmation sur les données ou les effets juridiques/i);
  expect(text).toMatch(language === 'en' ? /External brief delivery by email is not implemented/i : /L’envoi externe des notes par courriel n’est pas implémenté/i);
}

describe('product docs truth', () => {
  it('keeps EN/FR product-surface parity and renders the section on /docs', () => {
    assertParity(productSurface.en, productSurface.fr);
    expect(docsSource).toContain("import {");
    expect(docsSource).toContain('productSurface');
    expect(docsSource).toContain('productSurface[language]');
    expect(docsSource).toContain('id="product"');
    expect(docsSource).toContain('surface.topics.map');
    expect(docsSource).toContain('surface.boundaries.map');
    expect(docsSource).toContain("product: 'Product surfaces and limits'");
    expect(docsSource).toContain("product: 'Surfaces produit et limites'");
    expect(cssSource).toContain('[data-docs-part="surface-topic"]');
    expect(cssSource).toContain('[data-docs-part="surface-boundaries"]');
    // Existing API docs search and status-region contracts stay intact.
    expect(docsSource).toContain('{notice && <p data-docs-part="copy-status" role="status">');
    expect(docsSource).toContain('{terms.length > 0 && <p className="sr-only" role="status">');
    expect(contentSource).toContain('export const allEndpoints');
  });

  it.each(['en', 'fr'] as const)('states the shipped product-surface facts and route shape (%s)', language => {
    const text = surfaceText(productSurface[language]);
    expectRouteSetupFacts(language, text);
    expectFeedFacts(language, text);
    expectFeedRemediationFacts(language, text);
    expectFeedResilienceFacts(language, text);
    expectFeedReductionFacts(language, text);
    expectS9CoverageFacts(language, text);
    expectProcurementAndClipFacts(language, text);
    expectWorkflowAndBoundaryFacts(language, text);
    expectM05InboxFacts(language, text);
    expectDeferredCoverageBoundaries(language, text);
  });

  it('honours the no all-clear, no hosted-deployment-claim and no rights-expansion constraints', () => {
    for (const language of ['en', 'fr'] as const) {
      const text = surfaceText(productSurface[language]);
      expect(text.toLowerCase()).not.toMatch(/\b(?:is|provides?|shows?|confirms?|means?)\s+(?:a\s+|an\s+)?(?:verified\s+)?all-clear\b/i);
      expect(text).not.toMatch(/\bconfirme(?:r)?\s+l’absence de changements\b/i);
      expect(text).not.toMatch(/\b(?:expands?|broadens?|grants?\s+(?:new|additional)\s+rights)\b/i);
      expect(text).not.toMatch(/\bdeployed\b/i);
      expect(text).not.toMatch(/\b(?:is|are|now)\s+(?:live\s+)?in\s+production\b/i);
      expect(text).toMatch(language === 'en'
        ? /not availability in a hosted environment/i
        : /et non sa disponibilité dans un environnement hébergé/i);
      expect(text).toMatch(language === 'en'
        ? /does not assert that these surfaces are available in a hosted environment/i
        : /n’affirme pas la disponibilité de ces surfaces dans un environnement hébergé/i);
    }
    expect(surfaceText(productSurface.en)).toMatch(/primary workspace screen and default landing surface/i);
    expect(surfaceText(productSurface.en)).toMatch(/continuous cross-file stream of rich cards/i);
    expect(surfaceText(productSurface.fr)).toMatch(/écran principal de l’espace de travail et la surface d’atterrissage par défaut/i);
    expect(surfaceText(productSurface.fr)).toMatch(/flux continu inter-dossiers de cartes riches/i);
    expect(surfaceText(productSurface.en)).toMatch(/not an all-clear/i);
    expect(surfaceText(productSurface.fr)).toMatch(/pas une confirmation d’absence de changements/i);
    expect(surfaceText(productSurface.en)).toMatch(/no rights or excerpt expansion/i);
    expect(surfaceText(productSurface.fr)).toMatch(/sans étendre les droits ni les extraits/i);
    expect(docsSource).not.toMatch(/\bdeployed\b/i);
  });

  it('reconciles JOURNEYS and FRICTION to the current route shape without stale assignment claims', () => {
    const combined = `${journeys}\n${friction}`;
    // No stale assignment/resolve "not implemented" claims (historical notes are dated and superseded).
    expect(combined).not.toMatch(/\bassignment\b[^.\n]{0,140}\b(?:not implemented|not available|unavailable)\b/i);
    expect(combined).not.toMatch(/\b(?:not implemented|not available|unavailable)\b[^.\n]{0,140}\bassignment\b/i);
    expect(combined).not.toMatch(/\bresolve\b[^.\n]{0,100}\b(?:not implemented|not available|unavailable)\b/i);
    expect(combined).not.toMatch(/\b(?:not implemented|not available|unavailable)\b[^.\n]{0,100}\bresolve\b/i);
    expect(combined).not.toMatch(/assignment and resolution do not/i);
    expect(combined).not.toMatch(/no assignment permissions or audit trail/i);
    expect(combined).not.toMatch(/assign\/resolve controls/i);
    expect(combined).not.toMatch(/assignment\/backup, due dates and resolution are explicitly unavailable/i);

    for (const text of [journeys, friction]) {
      expect(text).toContain('0028_policy_file_event_workflow.sql');
      expect(text).toMatch(/delivered in (?:the )?(?:source )?tree|delivered in tree/i);
      expect(text).toMatch(/requires? (?:an operator to )?apply migration 0028|requires operator migration apply/i);
      expect(text).toMatch(/requires?[^.]*migration 0028|migration 0028[^.]*apply/i);
    }

    // Correct route shape, with no stale /:lang/workspaces/:workspaceId anchors.
    for (const text of [journeys, friction]) {
      expect(text).not.toContain('/:lang/workspaces/:workspaceId');
      expect(text).not.toContain('/:lang/workspaces/share');
      expect(text).not.toMatch(/\/:lang\/workspaces\/:workspaceId/);
    }
    expect(journeys).toContain('/workspaces/:workspaceId');
    expect(journeys).toContain('?lang=fr');
    expect(journeys).toContain('/workspaces/share/:token');
    expect(journeys).toContain('/brief-share/:token');
    for (const route of ['/:lang/record/:chainId', '/:lang/brief/:briefId', '/:lang/parlvu/:sessionId',
      '/procurement', '/sign-in?continue=...', '/docs']) {
      expect(journeys, route).toContain(route);
    }
    expect(journeys).toMatch(/Historical note \(16 December 2026, superseded\)/);
    expect(journeys).toMatch(/Historical \(16 Dec 2026\)/);
  });

  it('keeps shipped journey coverage and remaining boundaries in JOURNEYS', () => {
    expect(journeys).toMatch(/single-workspace post-login lands on Feed/i);
    expect(journeys).toMatch(/cross-file Feed is the primary workspace screen and default landing surface/i);
    expect(journeys).toMatch(/continuous rich cross-file stream of source cards/i);
    expect(journeys).toMatch(/autosaves drafts with explicit Save and review\/Confirm/i);
    expect(journeys).toMatch(/explains matches, supports proof-gated actions and in-place reader/i);
    expect(journeys).toMatch(/Personal unread\/review remains independent/i);
    expect(journeys).toMatch(/durable cursor-paged cross-file personal unread Inbox/i);
    expect(journeys).toMatch(/M05 Stage 1/i);
    expect(journeys).toMatch(/paging writes no read receipts and marks nothing read/i);
    expect(journeys).toMatch(/M05 remains partial/i);
    expect(journeys).toMatch(/Feed durable source cursors|durable source cursors/i);
    expect(journeys).toMatch(/personal Mark shown read shown-set review over the exact captured visible set with Undo/i);
    expect(journeys).toContain('0030_policy_file_event_review.sql');
    expect(journeys).toMatch(/hosted use requires (?:an )?operator migration 0030/i);
    expect(journeys).toMatch(/reviewAvailable: false/);
    expect(journeys).toMatch(/no shared Reviewed baseline/i);
    expect(journeys).toMatch(/Undo/);
    expect(journeys).toMatch(/unified (?:grouped )?saved-evidence list/i);
    expect(journeys).toMatch(/bounded revision comparison/i);
    expect(journeys).toContain('<del>/<ins>');
    expect(journeys).toMatch(/bills and consultations metadata-only under D-08/i);
    expect(journeys).toMatch(/durable cross-file Feed read\/paging\/history|durable cross-file Feed read\/paging\/read history/i);
    expect(journeys).toMatch(/full M05 replay acceptance scenario/i);
    expect(journeys).toMatch(/full unified timeline(?: and|\/)full revision comparison|full unified timeline\/full revision comparison/i);
    expect(journeys).not.toMatch(/review snapshot[- ]position/i);
    expect(journeys).not.toMatch(/unified evidence list and full revision comparison remain outstanding/i);
    expect(journeys).toMatch(/filtered\/selected-set truth/i);
    expect(journeys).toMatch(/12 policy files, 60 rows and 20 rows per file/i);
    expect(journeys).toMatch(/proof-backed rows offer Save to file \/ Add to brief/i);
    expect(journeys).toMatch(/non-proof rows remain read-only/i);
    expect(journeys).toMatch(/consultations catalogue metadata-only/);
    expect(journeys).toMatch(/0029_policy_file_consultation_evidence\.sql/);
    expect(journeys).toMatch(/API worker and Home redeploy/i);
    expect(journeys).toMatch(/funding evidence, publications, written questions/i);
    expect(journeys).toMatch(/reader in place and preserves filters, scroll, URL and focus/i);
    expect(journeys).toMatch(/Saved brief snapshot share internal\/external/i);
    expect(journeys).toMatch(/create revision and replacement link/i);
    expect(journeys).toMatch(/Find a chain link with safe `from`/i);
    expect(journeys).toMatch(/returns to exact record anchor/i);
    expect(journeys).toMatch(/private, no-store/i);
    expect(journeys).toMatch(/server-side search and pagination over all published chains/i);
    expect(journeys).toMatch(/watched and added chains pinned\/selectable/i);
    expect(journeys).toMatch(/hidden selections preserved/i);
    expect(journeys).toMatch(/3–10 enforced/i);
    expect(journeys).toMatch(/observation-dated and immutable/i);
    expect(journeys).toMatch(/cite-clip-to-brief/i);
    expect(journeys).toMatch(/Digest preview is preview-only/i);
    expect(journeys).toMatch(/urgent alerts and notification delivery not implemented and blocked/i);
    expect(journeys).toMatch(/S4 proof expansion/i);
    expect(journeys).toMatch(/S9 source×language coverage matrix/i);
    expect(journeys).toMatch(/S9[^.]{0,140}Stage 1[^.]{0,140}delivered in this source tree/i);
    expect(journeys).toMatch(/S9 Stage 2[^.]*deferred/i);
    expect(journeys).toMatch(/languages\.en\/fr/);
    expect(journeys).toMatch(/closed state vocabulary/i);
    expect(journeys).toMatch(/closed structured reason codes/i);
    expect(journeys).toMatch(/a cell is `checked` only when the API producer explicitly reports that source\+language as covered\/checked/i);
    expect(journeys).toMatch(/any other state stops all-clear/i);
    expect(journeys).toMatch(/aggregate source state is never copied into language cells/i);
    expect(journeys).toMatch(/producer-language-not-reported/i);
    expect(journeys).toMatch(/conservative mixed cross-file rollup|conservative mixed truth/i);
    expect(journeys).toMatch(/durable Gazette lane checks remain in (?:existing )?Inbox\/Watchlist and are not merged|not merged with durable Gazette lane checks in Inbox\/Watchlist/i);
    expect(journeys).toMatch(/accessible EN\/FR-localized[^.]*source × language table/i);
    expect(journeys).toMatch(/no migration, backfill or persisted coverage snapshot/i);
    expect(journeys).toMatch(/no new source-rights expansion/i);
    expect(journeys).toMatch(/Gazette manual checks remain a dark feature/i);
    expect(journeys).toMatch(/external brief email delivery/i);
    expect(journeys).toMatch(/not an all-clear/i);
    expect(journeys).toMatch(/newest source-reported date first/i);
    expect(journeys).toMatch(/previewUnavailable/);
    expect(journeys).toMatch(/Preview unavailable — last check/);
    expect(journeys).toMatch(/legacy hosted failed rows not bulk-reset/i);
    expect(journeys).toMatch(/flattened one-container cards/i);
    expect(journeys).toMatch(/inline next to affected files/i);
    expect(journeys).toMatch(/flat divider-separated (?:list|stream)/i);
    expect(journeys).toMatch(/quiet footer (?:files and full coverage|files\/coverage) sections/i);
    expect(journeys).toMatch(/no right-hand (?:Your )?files rail/i);
    expect(journeys).toMatch(/triage-only Inbox canvas/i);
    expect(journeys).toMatch(/Coverage details disclosure/i);
    expect(journeys).toMatch(/More in this workspace links/i);
    expect(journeys).toMatch(/Feed → History → Evidence → Team notes/i);
    expect(journeys).toMatch(/Event record details/i);
    expect(journeys).toMatch(/Record details/i);
    expect(journeys).toMatch(/Reading notes/i);
  });

  it('keeps resolved statuses and real remaining friction in FRICTION', () => {
    expect(friction).toMatch(/Resolved in tree\.\*\* Policy files has one primary/i);
    expect(friction).toMatch(/Partially resolved in tree\.\*\* The file page provides in-place/i);
    expect(friction).toMatch(/Partially resolved in tree\.\*\* Proof-gated Save to file/i);
    expect(friction).toMatch(/Resolved in tree\.\*\* Saved brief detail supports Share snapshot/i);
    expect(friction).toMatch(/Resolved in tree \(core\)\.\*\* Workspace home is Feed-first/i);
    expect(friction).toMatch(/continuous rich cross-file stream of source cards/i);
    expect(friction).toMatch(/Proof-capable Feed row\/reader offers Save to file \/ Add to brief/i);
    expect(friction).toMatch(/Resolved in tree\.\*\* Workspace watch views include Find a chain/i);
    expect(friction).toMatch(/Resolved in tree\.\*\* Watch returns to exact record anchor/i);
    expect(friction).toMatch(/Resolved in tree\.\*\* Server-side bounded search\/pagination over all published chains/i);
    expect(friction).toMatch(/Resolved in tree\.\*\* Saved\/duplicate clip offers `cite-clip-to-brief`/i);
    expect(friction).toMatch(/Delivered in tree via additive migration/i);
    expect(friction).toMatch(/bounded preview/i);
    expect(friction).toMatch(/S4 proof expansion/i);
    expect(friction).toMatch(/S9 source×language coverage matrix/i);
    expect(friction).toMatch(/S9[^.]{0,140}Stage 1[^.]{0,140}delivered in this source tree/i);
    expect(friction).toMatch(/S9 Stage 2[^.]*deferred/i);
    expect(friction).toMatch(/languages\.en\/fr/);
    expect(friction).toMatch(/accessible EN\/FR-localized source × language coverage tables/i);
    expect(friction).toMatch(/closed states and structured reason codes/i);
    expect(friction).toMatch(/a cell is `checked` only when the API producer explicitly reports source\+language covered\/checked/i);
    expect(friction).toMatch(/any other state stops all-clear/i);
    expect(friction).toMatch(/aggregate source state is never copied into language cells/i);
    expect(friction).toMatch(/producer-language-not-reported/i);
    expect(friction).toMatch(/conservative mixed truth rather than strongest-state-only/i);
    expect(friction).toMatch(/durable Gazette lane checks remain in Inbox\/Watchlist and are not merged/i);
    expect(friction).toMatch(/no migration, backfill or persisted coverage snapshot/i);
    expect(friction).toMatch(/no new source-rights expansion is claimed/i);
    expect(friction).toMatch(/urgent alerts\/notifications delivery is not implemented and remains blocked/i);
    expect(friction).toMatch(/digest is preview-only/i);
    expect(friction).toMatch(/manual invite copy|must be copied manually/i);
    expect(friction).toMatch(/no external brief email delivery/i);
    expect(friction).toMatch(/consultation catalogue metadata-only rows under D-08 OGL scope/);
    expect(friction).toMatch(/0029_policy_file_consultation_evidence\.sql/);
    expect(friction).toMatch(/API worker and Home redeploy/i);
    expect(friction).toMatch(/funding evidence, publications, written questions/i);
    expect(friction).toMatch(/partially resolved in tree\.\*\* Policy-file Evidence now presents/i);
    expect(friction).toMatch(/personal Mark shown read shown-set review over the exact captured visible set with Undo/i);
    expect(friction).toContain('0030_policy_file_event_review.sql');
    expect(friction).toMatch(/hosted use requires (?:an )?operator migration 0030/i);
    expect(friction).toMatch(/reviewAvailable: false/);
    expect(friction).toMatch(/no shared Reviewed baseline/i);
    expect(friction).toMatch(/unified (?:grouped )?saved-evidence list/i);
    expect(friction).toMatch(/bounded revision comparison/i);
    expect(friction).toContain('<del>/<ins>');
    expect(friction).toMatch(/bills and consultations metadata-only under D-08/i);
    expect(friction).toMatch(/durable cross-file Feed read\/paging\/history|durable cross-file Feed read\/paging\/read history/i);
    expect(friction).toMatch(/full M05 replay acceptance scenario/i);
    expect(friction).toMatch(/full unified timeline (?:and|\/) full revision comparison remain bounded/i);
    expect(friction).not.toMatch(/review snapshot[- ]position/i);
    expect(friction).toMatch(/newest source-reported date first/i);
    expect(friction).toMatch(/previewUnavailable/);
    expect(friction).toMatch(/Preview unavailable — last check/);
    expect(friction).toMatch(/legacy hosted failed rows not bulk-reset/i);
    expect(friction).toMatch(/flattened one-container cards/i);
    expect(friction).toMatch(/inline next to (?:affected|affected) files/i);
    expect(friction).toMatch(/flat divider-separated stream/i);
    expect(friction).toMatch(/quiet footer files\/coverage sections/i);
    expect(friction).toMatch(/no right-hand (?:Your )?files rail/i);
    expect(friction).toMatch(/triage-only Inbox canvas/i);
    expect(friction).toMatch(/Coverage details disclosure/i);
    expect(friction).toMatch(/More in this workspace links/i);
    expect(friction).toMatch(/Feed → History → Evidence → Team notes/i);
    expect(friction).toMatch(/Coverage by source and language/i);
    expect(friction).toMatch(/Event record details/i);
    expect(friction).toMatch(/Record details/i);
    expect(friction).toMatch(/Reading notes/i);
    expect(friction).toMatch(/M05\/M15 gaps open/i);
  });

  it('keeps the licence register honest about consultation metadata-only evidence and deferred sources', () => {
    expect(licenceRegister).toMatch(/Workspace feed and saved evidence/);
    expect(licenceRegister).toContain('0029_policy_file_consultation_evidence.sql');
    expect(licenceRegister).toMatch(/never include descriptions, rationale, target audience, outcome reports or report links, participation notices, submissions, notice text, excerpts or body text/i);
    expect(licenceRegister).toMatch(/Funding evidence expansion, publications, written questions, ordinary Gazette watch rows and other S4 source types remain read-only\/deferred/i);
    expect(licenceRegister).toMatch(/migration was not applied and nothing was deployed by this change/i);
    expect(licenceRegister).toMatch(/not a hosted deployment claim/i);
  });

  it('updates only the stale current-state boundary in EXPERIENCE', () => {
    expect(experience).toMatch(/18 December 2026 current-state boundary note/i);
    expect(experience).toMatch(/S8 assignment, backup, due date, resolve and reopen are delivered in this source tree/i);
    expect(experience).toMatch(/0028_policy_file_event_workflow\.sql/);
    expect(experience).toMatch(/hosted use requires an operator to apply migration 0028/i);
    expect(experience).toMatch(/Digest preview is preview-only/i);
    expect(experience).toMatch(/S4 proof expansion remains deferred/i);
    expect(experience).toMatch(/S9 source×language coverage matrix Stage 1 is delivered in this source tree/i);
    expect(experience).toMatch(/closed states and structured reason codes/i);
    expect(experience).toMatch(/strict all-clear/i);
    expect(experience).toMatch(/conservative mixed cross-file rollup/i);
    expect(experience).toMatch(/live-preview cells kept separate from durable Gazette lanes/i);
    expect(experience).toMatch(/no migration, backfill or persisted coverage snapshot/i);
    expect(experience).toMatch(/S9 Stage 2 persistence remains deferred/i);
    expect(experience).toMatch(/no hosted deployment claim/i);
    expect(experience).not.toMatch(/S9 source×language coverage matrix are not built/i);
    expect(experience).not.toMatch(/assignment and resolution do not/i);
    expect(experience).not.toMatch(/The current create\/edit paths, source-to-evidence capture, brief sharing, workspace home, and role editor do not yet provide/i);
    expect(experience).not.toMatch(/All inbox-wide, unified evidence, paged history, comparison, assignment, brief snapshot, customizable RBAC, digest, and notification behavior is a \*\*target\*\*, not implemented behavior/i);
    expect(experience).toMatch(/workspace home is \*\*Feed-first\*\*/i);
    expect(experience).toMatch(/rich unified cross-file stream of source cards/i);
    expect(experience).toMatch(/durable, cursor-paged cross-file personal unread Inbox/i);
    expect(experience).toMatch(/M05 is \*\*partial \/ Stage 1 only\*\*/i);
    expect(experience).toMatch(/the Feed stays a bounded live preview/i);
    expect(experience).toMatch(/M15 is \*\*partial \/ Stage 1 only\*\*/i);
    expect(experience).toMatch(/0030_policy_file_event_review\.sql/);
    expect(experience).toMatch(/hosted use requires an operator to apply migration 0030/i);
    expect(experience).toMatch(/reviewAvailable: false/);
    expect(experience).toMatch(/exact captured visible set/i);
    expect(experience).toMatch(/Undo restores those reviewed changes to unread/i);
    expect(experience).toMatch(/one member’s review never clears another member’s Inbox/i);
    expect(experience).toMatch(/no shared Reviewed baseline/i);
    expect(experience).toMatch(/no whole-file clear-all is offered/i);
    expect(experience).toMatch(/Policy-file Evidence section presents all synchronously loaded typed saved evidence families/i);
    expect(experience).toMatch(/unified saved-evidence list/i);
    expect(experience).toMatch(/bills and consultations metadata-only under D-08/i);
    expect(experience).toContain('<del>/<ins>');
    expect(experience).toMatch(/explicit comparison unavailable/i);
    expect(experience).toMatch(/durable cross-file Feed read\/paging\/read history/i);
    expect(experience).toMatch(/durable source cursors and complete monitoring\/replay guarantees/i);
    expect(experience).toMatch(/full M05 replay acceptance scenario/i);
    expect(experience).toMatch(/full unified timeline and full revision comparison remain bounded/i);
    expect(experience).not.toMatch(/review snapshot[- ]position/i);
    expect(experience).not.toMatch(/a unified evidence list, and full revision comparison\/timeline remain outstanding/i);
    expect(experience).not.toMatch(/Still \*\*target, not implemented\*\*: durable inbox paging/i);
    expect(experience).toMatch(/procurement V5\.3\/FIN-15\/FIN-16 rules are unchanged/i);
    expect(experience).toMatch(/auto-sorted newest source-reported date first/i);
    expect(experience).toMatch(/previewUnavailable/);
    expect(experience).toMatch(/Preview unavailable — last check/);
    expect(experience).toMatch(/no migration is involved|no migration and no bulk reset/i);
    expect(experience).toMatch(/one authoritative coverage\/boundary\/no-all-clear note in a footer/i);
    expect(experience).toMatch(/inline next to affected files/i);
    expect(experience).toMatch(/flat divider-separated stream/i);
    expect(experience).toMatch(/quiet footer sections/i);
    expect(experience).toMatch(/no right-hand Your files rail/i);
    expect(experience).toMatch(/triage-only: the unread list/i);
    expect(experience).toMatch(/Coverage details disclosure/i);
    expect(experience).toMatch(/More in this workspace/i);
    expect(experience).toMatch(/Feed → History → Evidence → Team notes/i);
    expect(experience).toMatch(/Coverage by source and language/i);
    expect(experience).toMatch(/Event record details/i);
    expect(experience).toMatch(/Record details/i);
    expect(experience).toMatch(/Reading notes/i);
    expect(experience).toMatch(/one-container flattened cards/i);
  });

  it('states Feed remediation truth: source-reported-date sort, resilient preview checks and consolidated presentation', () => {
    const feedDocs = [journeys, friction, experience, contentSource];
    for (const text of feedDocs) {
      expect(text).toMatch(/newest source-reported date first|date déclarée par la source/i);
      expect(text).toMatch(/previewUnavailable/);
      expect(text).toMatch(/Preview unavailable — last check|Aperçu indisponible — dernière vérification/);
      expect(text).toMatch(/one bounded retry|un seul nouvel essai borné/i);
      expect(text).toMatch(/no migration|aucune migration/i);
      expect(text).toMatch(/legacy hosted[^.\n]{0,90}(?:outcome[’'=]*failed|failed rows)[^.\n]{0,90}(?:not bulk-reset|ne sont pas réinitialisées)/i);
      expect(text).toMatch(/More details disclosure|Plus de détails/i);
      expect(text).toMatch(/one primary action per card|une seule action principale par carte/i);
    }
    for (const text of [journeys, friction, experience]) {
      expect(text).toMatch(/footer coverage\/boundary\/no-all-clear note|footer boundary\/no-all-clear note|coverage\/boundary\/no-all-clear note in a footer/i);
      expect(text).toMatch(/inline next to (?:the )?affected files/i);
      expect(text).toMatch(/flat divider-separated (?:list|stream)/i);
      expect(text).toMatch(/quiet footer/i);
      expect(text).not.toMatch(/quiet (?:desktop )?(?:Your )?files rail/i);
      expect(text).toMatch(/no right-hand (?:Your )?(?:files )?rail/i);
      expect(text).toMatch(/flattened one-container cards|one-container flattened cards|one-container cards/i);
      expect(text).toMatch(/M05[^\n]{0,200}partial|M05\/M15[^\n]{0,100}partial/i);
      expect(text).toMatch(/M15[^\n]{0,200}partial/i);
    }
    const docsCorpus = [journeys, friction, experience, contentSource, docsSource].join('\n');
    expect(docsCorpus).not.toMatch(/cards in server row order/i);
  });

  it('keeps M05 Stage 1 Inbox paging truthful and retires stale preview-paging wording', () => {
    for (const language of ['en', 'fr'] as const) {
      expectM05InboxFacts(language, surfaceText(productSurface[language]));
    }
    const docsCorpus = [journeys, friction, experience, contentSource, docsSource].join('\n');
    // Retired "bounded Inbox unread preview / paging not built" wording must not return.
    expect(docsCorpus).not.toMatch(/until durable inbox paging lands \(M05\)/i);
    expect(docsCorpus).not.toMatch(/M05 durable paging not built/i);
    expect(docsCorpus).not.toMatch(/durable inbox paging \(M05\) is built/i);
    expect(docsCorpus).not.toMatch(/boîte de réception[^.\n]*reste limité tant que la pagination durable \(M05\)/i);
    expect(docsCorpus).not.toMatch(/preview remains bounded/i);
    // Retired "review snapshot position / unified evidence list / full comparison outstanding" wording.
    expect(docsCorpus).not.toMatch(/review snapshot[- ]position/i);
    expect(docsCorpus).not.toMatch(/review snapshot-position semantics beyond the personal visit baseline/i);
    expect(docsCorpus).not.toMatch(/unified evidence list and full revision comparison remain outstanding/i);
    expect(docsCorpus).not.toMatch(/a unified evidence list, and full revision comparison\/timeline remain outstanding/i);
    expect(docsCorpus).not.toMatch(/one unified evidence list is still unbuilt/i);
    expect(docsCorpus).not.toMatch(/one typed Evidence list[^.\n]*not built/i);
    expect(docsCorpus).not.toMatch(/no migration, backfill or persisted snapshot/i);
    expect(docsCorpus).not.toMatch(/existing tables with no migration/i);
    expect(docsCorpus).not.toMatch(/existing tables \(no migration\)/i);
    // Never claim M05 or M15 is complete, an all-clear, or complete monitoring; remaining gaps stay explicit.
    expect(docsCorpus).not.toMatch(/\bM05(?:\s+(?:is|now|has))?\s+(?:fully\s+)?complete(?:d)?\b/i);
    expect(docsCorpus).not.toMatch(/\bM05 complete\b/i);
    expect(docsCorpus).not.toMatch(/\bM15(?:\s+(?:is|now|has))?\s+(?:fully\s+)?complete(?:d)?\b/i);
    expect(docsCorpus).not.toMatch(/\bM15 complete\b/i);
    expect(docsCorpus).not.toMatch(/\b(?:is|are|provides?|delivers?|shows?|confirms?|means?)\s+(?:a\s+|an\s+)?(?:verified\s+|blanket\s+|complete\s+)?all-clear\b/i);
    expect(docsCorpus).not.toMatch(/\bconfirme(?:r)?\s+l’absence de changements\b/i);
    for (const match of docsCorpus.matchAll(/\bcomplete monitoring(?: and replay)?\b/gi)) {
      const from = Math.max(0, (match.index ?? 0) - 220);
      const to = Math.min(docsCorpus.length, (match.index ?? 0) + match[0].length + 260);
      const context = docsCorpus.slice(from, to);
      expect(context, context).toMatch(/\b(?:not|no|never|without|unbuilt|bounded|remain|remaining)\b/i);
    }
    for (const text of [journeys, friction, experience, contentSource]) {
      expect(text).toMatch(/M05/);
      expect(text).toMatch(/M15/);
      expect(text).toMatch(/durable[^.\n]*(?:cursor-paged|paginée par curseur)[^.\n]*(?:Inbox|boîte de réception)/i);
      expect(text).toMatch(/M05 (?:Stage 1|phase 1)|M05 (?:remains partial|reste partielle)|M05 is \*\*partial/i);
      expect(text).toMatch(/Feed[^.\n]*(?:bounded live preview|aperçu en direct borné)|(?:bounded live preview|aperçu en direct borné)[^.\n]*Feed/i);
      expect(text).toMatch(/0030_policy_file_event_review\.sql/);
      expect(text).toMatch(/Mark shown read/);
      expect(text).toMatch(/reviewAvailable: false/);
      expect(text).toMatch(/Undo|Annuler/i);
      expect(text).toMatch(/no shared Reviewed baseline|aucune référence partagée « Examiné »/i);
      expect(text).toMatch(/exact captured visible set|ensemble visible exact capturé/i);
      expect(text).toMatch(/durable cross-file Feed read|lecture, la pagination et l’historique de lecture durables/i);
      expect(text).toMatch(/durable source cursors|curseurs sources durables/i);
      expect(text).toMatch(/complete monitoring\/replay guarantees|garanties complètes de surveillance et de rejeu/i);
      expect(text).toMatch(/filtered\/selected-set|ensembles filtrés\/sélectionnés/i);
      expect(text).toMatch(/full M05 (?:replay )?acceptance scenario|scénario d’acceptation complet M05/i);
      expect(text).toMatch(/unified (?:grouped )?saved-evidence list|liste groupée accessible|Policy-file Evidence|section Preuves/i);
      expect(text).toMatch(/metadata-only under D-08|métadonnées en vertu de D-08/i);
      expect(text).toMatch(/bounded revision comparison|phase 1 bornée de comparaison des révisions/i);
      expect(text).toContain('<del>/<ins>');
      expect(text).toMatch(/comparison unavailable|comparaison indisponible/i);
      expect(text).toMatch(/full unified timeline|chronologie unifiée complète/i);
    }
    for (const text of [journeys, friction, experience]) {
      expect(text).toMatch(/M05 remains partial|M05 is \*\*partial \/ Stage 1 only\*\*|M05 reste partielle/i);
      expect(text).toMatch(/M15 remains partial|M15 is \*\*partial \/ Stage 1 only\*\*|M15 reste partielle/i);
      expect(text).toMatch(/filtered\/selected-set|ensembles filtrés\/sélectionnés/i);
      expect(text).toMatch(/full revision comparison|comparaison complète des révisions/i);
    }
    // /docs and shared docs content must not imply the Inbox preview is still bounded.
    expect(docsSource).not.toMatch(/preview remains bounded/i);
    expect(contentSource).not.toMatch(/preview remains bounded/i);
    expect(surfaceText(productSurface.en)).not.toMatch(/preview remains bounded/i);
    expect(surfaceText(productSurface.fr)).not.toMatch(/aperçu[^.\n]*reste limité/i);
    // No hosted deployment claim attached to this Stage 1 slice.
    expect(docsCorpus).not.toMatch(/M05[^.\n]*deployed/i);
    expect(docsCorpus).not.toMatch(/M15[^.\n]*deployed/i);
  });

  it('states the Inbox and policy-file IA reductions truthfully in EN/FR content and docs', () => {
    for (const language of ['en', 'fr'] as const) {
      const text = surfaceText(productSurface[language]);
      expect(text).toMatch(language === 'en'
        ? /The Inbox canvas is triage-only/i
        : /La zone de travail de la boîte de réception est consacrée au tri/i);
      expect(text).toMatch(language === 'en'
        ? /compact visit bar replaces the former activity card/i
        : /barre de visite compacte remplace l’ancienne carte d’activité/i);
      expect(text).toMatch(language === 'en' ? /review legend is screen-reader-only/i : /légende d’examen est réservée aux lecteurs d’écran/i);
      expect(text).toMatch(language === 'en' ? /unread summary and page summary are combined/i : /résumé des non-lus et le résumé de page sont regroupés/i);
      expect(text).toMatch(language === 'en' ? /per-item repeated file labels are removed/i : /l’étiquette de dossier répétée sur chaque élément est supprimée/i);
      expect(text).toMatch(language === 'en'
        ? /compact More in this workspace navigation links to Policy files, Briefings and Watchlist/i
        : /navigation compacte « Plus dans cet espace de travail » renvoie vers Dossiers, Notes de breffage et Liste de veille/i);
      expect(text).toMatch(language === 'en' ? /Coverage details disclosure/i : /panneau Détails de la couverture/i);
      expect(text).toMatch(language === 'en'
        ? /missing\/unconfigured language warnings and boundary notes remain inline/i
        : /avertissements de langues manquantes ou non configurées et les notes de limites restent en ligne/i);
      expect(text).toMatch(language === 'en'
        ? /policy-file page reads Feed → History → Evidence → Team notes in that order/i
        : /page du dossier se lit Fil → Historique → Preuves → Notes de l’équipe dans cet ordre/i);
      expect(text).toMatch(language === 'en'
        ? /watch setup and criteria summary sit in a footer disclosure/i
        : /configuration de la veille et le résumé des critères se trouvent dans un panneau de pied de page/i);
      expect(text).toMatch(language === 'en'
        ? /Coverage by source and language disclosure/i
        : /panneau accessible « Couverture par source et langue »/i);
      expect(text).toMatch(language === 'en'
        ? /comparison first with per-event source\/date metadata under Event record details/i
        : /montre d’abord la comparaison puis les métadonnées de source et de date de chaque événement sous « Détails du registre de l’événement »/i);
      expect(text).toMatch(language === 'en'
        ? /revision, date and ParlVu range under Record details/i
        : /révision, la date et la plage ParlVu sous « Détails du document »/i);
      expect(text).toMatch(language === 'en'
        ? /consolidated once into a Reading notes footer disclosure/i
        : /regroupés une seule fois dans un panneau de pied de page « Notes de lecture »/i);
    }
    const docsCorpus = [journeys, friction, experience, contentSource, docsSource].join('\n');
    expect(docsCorpus).not.toMatch(/source-family quick chips that set the source filter/i);
    expect(docsCorpus).not.toMatch(/flattened quiet Your files rail/i);
    expect(docsCorpus).not.toMatch(/quiet desktop Your files rail/i);
    expect(docsCorpus).not.toMatch(/source\/record\/briefing lists remain secondary/i);
  });

  it('states the monitoring-surface IA reductions truthfully in EN/FR content and docs', () => {
    for (const language of ['en', 'fr'] as const) {
      const text = surfaceText(productSurface[language]);
      expect(text).toMatch(language === 'en'
        ? /Policy files is a flat canvas with a compact header[^.]*About monitoring and access disclosure/i
        : /Dossiers est une surface plane avec un en-tête compact[^.]*« Sur la surveillance et l’accès »/i);
      expect(text).toMatch(language === 'en'
        ? /file list shows titles only and does not show per-file monitoring status/i
        : /liste des dossiers n’affiche que les titres et ne montre pas l’état de surveillance par dossier/i);
      expect(text).toMatch(language === 'en'
        ? /one primary action per step[^.]*exclusions fields[^.]*native disclosures[^.]*exclusions open automatically when a saved value or validation error is present/i
        : /une seule action principale par étape[^.]*champs facultatifs d’exclusions[^.]*panneaux natifs[^.]*exclusions s’ouvrent automatiquement lorsqu’une valeur enregistrée ou une erreur de validation est présente/i);
      expect(text).toMatch(language === 'en'
        ? /zero-retrieval-unit copy live in native disclosures/i
        : /zéro unité de consultation se trouvent dans des panneaux natifs/i);
      expect(text).toMatch(language === 'en'
        ? /Saved sources keeps its library, search and filters primary[^.]*provision lookup in a quiet disclosure above the saved library[^.]*saved rows do not show excerpts because the existing API does not return them/i
        : /Sources enregistrées garde la bibliothèque, la recherche et les filtres au premier plan[^.]*recherche d’une disposition fédérale dans un panneau discret au-dessus de la bibliothèque enregistrée[^.]*lignes enregistrées n’affichent pas d’extraits parce que l’API existante ne les renvoie pas/i);
      expect(text).toMatch(language === 'en'
        ? /Watchlist keeps items, state, last check, result, file and official link primary[^.]*filters and add-to-watchlist in disclosures, five compact columns[^.]*follow form preserved/i
        : /liste de veille garde les éléments, l’état, la dernière vérification, le résultat, le dossier et le lien officiel au premier plan[^.]*filtres et l’ajout à la liste de veille dans des panneaux, cinq colonnes compactes[^.]*formulaire de suivi conservé/i);
      expect(text).toMatch(language === 'en'
        ? /Check details disclosure[^.]*coverage caveat stated once per view/i
        : /panneau « Détails de la vérification »[^.]*mise en garde de couverture indiquée une seule fois par vue/i);
      expect(text).toMatch(language === 'en'
        ? /terms editor sits in a quiet disclosure[^.]*Editions checked disclosure[^.]*blocked or exclusion explanations remain visible[^.]*feed boundary and charge are stated once per surface/i
        : /éditeur de termes se trouve dans un panneau discret[^.]*panneau « Éditions consultées »[^.]*explications de blocage ou d’exclusion restent visibles[^.]*limite du fil et les frais sont indiqués une seule fois par surface/i);
    }
    for (const text of [journeys, friction, experience]) {
      expect(text).toMatch(/About monitoring and access/i);
      expect(text).toMatch(/Check details/);
      expect(text).toMatch(/Editions checked/);
    }
    expect(experience).toMatch(/watch\/check\/add-to-brief\/save\/conversion gates/i);
    expect(journeys).toMatch(/Monitoring-surface IA reductions \(19 December 2026\)/);
    expect(journeys).toMatch(/no per-file monitoring status/i);
    expect(journeys).toMatch(/Saved sources[\s\S]{0,420}no excerpts in saved rows because the existing API does not return them/i);
    expect(friction).toMatch(/flat rows[^\n]{0,260}no excerpts/i);
  });

  it('states brief, share and Calendar/Live/ParlVu IA reductions truthfully in EN/FR content and docs', () => {
    for (const language of ['en', 'fr'] as const) {
      const text = surfaceText(productSurface[language]);
      expect(text).toMatch(language === 'en'
        ? /brief document and explicit selection of evidence, notes and checks remain primary/i
        : /document de la note et la sélection explicite des preuves, notes et vérifications restent au premier plan/i);
      expect(text).toMatch(language === 'en'
        ? /Selection and skeleton help prose sit in quiet disclosures, and brief-editor scaffolding and version history are disclosed/i
        : /textes d’aide sur la sélection et la structure se trouvent dans des panneaux discrets, et l’échafaudage et l’historique des versions de l’éditeur de note sont repliés/i);
      expect(text).toMatch(language === 'en'
        ? /correction scope and limits, Gazette attestation form and candidate lists sit in native disclosures/i
        : /portée et les limites de l’examen, le formulaire d’attestation de la Gazette et les listes de candidats se trouvent dans des panneaux natifs/i);
      expect(text).toMatch(language === 'en'
        ? /replacement workflow opening automatically when an action result is present and one shared reason hint/i
        : /flux de remplacement s’ouvrant automatiquement lorsqu’un résultat d’action est présent et un indice de motif commun/i);
      expect(text).toMatch(language === 'en'
        ? /Saved-brief lists lead with title, status, date and action/i
        : /listes de notes enregistrées mènent par le titre, l’état, la date et l’action/i);
      expect(text).toMatch(language === 'en'
        ? /recipient share page states its audience, fixed-snapshot and redaction boundary once at the top, with one quiet line for fixed snapshot, expiry and as-of date/i
        : /page de partage destinataire indique une seule fois en haut la limite d’audience, d’instantané fixe et de caviardage, avec une ligne discrète/i);
      expect(text).toMatch(language === 'en'
        ? /explicit selection and initialSelection[^.]*immutable snapshots[^.]*RBAC-gated internal and external links[^.]*manual copy-only external delivery with no external email[^.]*one-time token display[^.]*external redaction and no rights expansion are preserved/i
        : /sélection explicite et initialSelection[^.]*instantanés immuables[^.]*liens internes et externes contrôlés par RBAC[^.]*livraison externe manuelle par copie sans courriel externe[^.]*affichage unique du jeton[^.]*caviardage externe et l’absence d’extension des droits sont conservés/i);
      expect(text).toMatch(language === 'en'
        ? /day status text and agenda are primary[^.]*official chamber link secondary/i
        : /texte d’état du jour et l’ordre du jour sont principaux[^.]*lien officiel de la Chambre est secondaire/i);
      expect(text).toMatch(language === 'en'
        ? /Live merges the official ParlVu player into session details[^.]*compact offline availability strip/i
        : /direct intègre le lecteur ParlVu officiel aux détails de la séance[^.]*bande compacte de disponibilité hors ligne/i);
      expect(text).toMatch(language === 'en'
        ? /unofficial machine-transcript and official Hansard caveat once[^.]*follow and announce controls in one toolbar/i
        : /transcription automatique non officielle et de hansard officiel[^.]*contrôles de suivi et d’annonce dans une seule barre d’outils/i);
      expect(text).toMatch(language === 'en'
        ? /Public ParlVu chrome is de-emphasized with scoped styling only/i
        : /habillage public de ParlVu est atténué par style limité seulement/i);
      expect(text).toMatch(language === 'en'
        ? /no hosted, complete or all-clear claim is made/i
        : /aucune affirmation d’hébergement, de complétude ou d’absence de changements n’est faite/i);
    }
    for (const text of [journeys, friction, experience]) {
      expect(text).toMatch(/About this preview/i);
      expect(text).toMatch(/auto-opens|opening automatically|s’ouvrant automatiquement/i);
      expect(text).toMatch(/shared reason hint|indice de motif commun/i);
    }
    expect(journeys).toMatch(/recipient share states audience\/fixed-snapshot\/redaction boundary once at top/i);
    expect(friction).toMatch(/Preview and confirmation use zero retrieval units[\s\S]{0,220}About this preview[\s\S]{0,80}fact retained, de-emphasized/i);
  });

  it('keeps the docs page reduced and scannable while preserving every section and touch target', () => {
    expect(cssSource).not.toContain('counter-reset: docs-boundary');
    expect(cssSource).not.toContain('counter-reset');
    expect(cssSource).toContain('max-inline-size: 68ch');
    expect(cssSource).toContain('max-inline-size: 62rem');
    expect(cssSource).toContain('@media (width < 48rem)');
    expect(cssSource).toContain('min-block-size: 2.75rem');
    expect(docsSource).toContain('aria-labelledby="docs-page-title"');
    expect(docsSource).not.toContain('<aside data-docs-part="rail" aria-label={t.navigation}>');
    for (const anchor of ['authentication', 'product', 'discovery', 'statutes', 'publications', 'mcp', 'errors']) {
      expect(docsSource).toContain(`id="${anchor}"`);
    }
  });
});
