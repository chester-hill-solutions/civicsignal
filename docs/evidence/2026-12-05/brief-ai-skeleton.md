# AI skeleton for policy briefs — 2026-12-05

Brief authorship gains a middle rung between today's bare assembly and any
future full AI draft: an author-controlled skeleton, generated per language
(EN and FR retained separately), behind the existing workspace.brief_ai
gate. Briefs remain as rich or as bare as the author wants — with no
skeleton, saved briefs are byte-identical in structure to before.

## Considerations taken from the CHS CMS packages

Checked cms-agent, cms-core and cms-react before designing:

- Ordered sections as blocks (cms-react block outline): a brief frame is a
  list of sections the author can rename, remove bullets from, remove, or
  clear entirely. Bare is the default state, not a stripped-down failure.
- Draft-safe proposals (cms-agent pipeline): AI output is a proposal held
  in editor state only. Nothing persists until the existing explicit,
  fingerprinted save; loader revalidation does not clobber editor state
  (the editor is keyed by workspace and file, skeleton state is per
  language).
- Untrusted output allowlist (cms-core untrusted content): model output is
  parsed through a strict schema, treated as plain text, bounded in counts
  and lengths, and every bullet must resolve to a source in the author's
  current selection — invented or uncited bullets are dropped, never
  rendered with a fabricated citation.
- Host-controlled auth and bounded inputs (cms-agent): generation runs
  server-side behind requireFeature(workspace.brief_ai) plus the existing
  workspace lookup/read checks; prompt inputs are capped per source and
  note.
- Localization by host callback (cms-react): generation happens in the
  requested language (EN or FR prompt, labels and deterministic headings
  localized), using that language's selected sources.
- Explicit save, no autosave of proposals (cms-react autosave baseline
  discipline): the immutable saved-brief snapshot remains the only write.

The CMS block document model itself was not adopted: saved briefs are
immutable plain-text snapshots bound to fingerprinted selections, and a
block editor would be disproportionate here. The considerations were
adopted; no CMS dependency was added.

## What shipped

- src/web/policy-brief.ts: optional skeleton in assemblePolicyBrief.
  Sections render after the title and before notes/references; bullets
  show the resolved reference number or no citation. Shared caps
  (8 sections, 6 bullets, 200-char headings, 500-char bullets) apply to
  client preview and server save identically.
- src/web/policy-brief-skeleton.server.ts (new): deterministic grouping
  (legislation / Gazette observations / staff notes, localized) plus AI
  generation via Workers AI (@cf/meta/llama-3.3-70b-instruct-fp8-fast)
  with allowlist parsing. Any AI failure or unconfigured binding returns
  the deterministic grouping, labelled in the UI — generation never throws
  to the author.
- src/web/policy-saved-briefs.server.ts: skeleton() generation method
  reusing the validated selection loader; save input carries the optional
  skeleton, rejects bullets citing unselected sources, and includes the
  skeleton in the replay fingerprint. The skeleton lands in the stored
  snapshot.
- services/home: skeleton action branch gated by workspace.brief_ai,
  AI binding declared in the Home cf config, editor panel with per-language
  draft/edit/remove/clear controls, locked note on plans without the
  feature, and skeleton rendering in the saved-brief body with citation
  anchor links. EN and FR copy throughout.

## Verification

- Unit: test/policy-brief.test.ts (skeleton rendering, unresolved bullets),
  test/policy-brief-skeleton.test.ts (deterministic grouping EN/FR,
  allowlist parsing drops invented citations, AI success and fallback
  modes, bilingual prompt).
- Workerd D1: test/policy-saved-briefs.test.ts — skeleton save round-trip
  (text, snapshot, citation number) and rejection of bullets citing
  unselected sources; existing bilingual freeze/dedupe/permission tests
  unchanged and passing.
- typecheck:worker passes. typecheck:app errors are exactly the baseline
  (workspace-members.tsx 13, policy-file.tsx 2), verified unchanged.
  eslint clean on all touched files.

## Deployment

Not deployed from this session. Production untouched. The Home cf config
now declares the AI binding; the preview Home redeploy (established
preview path) picks it up, and until then generation falls back to the
deterministic grouping on any deployment without the binding. Live-model
quality review on the preview remains an operator step.

## Accountability

- Searched: CMS packages (cms-agent, cms-core, cms-react), existing brief
  assembly/save/gate code, and Workers AI usage in workspace-related.
- Used: existing gate spine (workspace.brief_ai), fingerprint save flow,
  selection loaders, and allowlist-validation patterns from CMS. No new
  dependency and no CMS code imported.
- Not enough: the CMS block editor/document model (saved briefs are
  fingerprinted plain-text snapshots; migration + editor wholesale is
  disproportionate); full AI prose (deferred — skeleton bullets only,
  each citing a selected source, author edits before anything saves).
