const usage = ' Each successful call uses one workspace unit, including an empty result.';

export const MCP_TOOL_DESCRIPTIONS = {
  brief_topic: 'Build the full structured evidence brief from federal statutes and regulations: up to 100 provisions, every corpus section, coverage, citation, sentiment and spread. Use statute_lookup for a narrower statutes-only list of matching sections, and cite_provision to verify an exact citation.' + usage,
  statute_lookup: 'List matching sections in federal statutes and regulations by topic: up to 50 items with that corpus’s coverage and attribution, not the full brief. Refine with the current instrument title if a former title surfaces transitional provisions. Pass a match’s extra.act and extra.section to cite_provision for exact text.' + usage,
  cite_provision: 'Retrieve an exact provision, including repealed provisions where indexed. Start here when you know the instrument and section. Supply the full official instrument title in act and the section label in section. Check the returned status and official source URL before citing it.' + usage,
  statute_changes: 'Read observed corpus additions, changes and removals in ingestion order. Pass nextAfter as the next after cursor. Returns citation and provenance metadata only. Verify when a legal change took effect against the official source.' + usage,
  list_publication_pipelines: 'Find and count CivicSignal federal publication pipelines by exact ID, name, priority, or acquisition status. Returns a dated inventory snapshot. For queryable sources, follow the live capabilities URL in the result. Uses zero workspace units.',
  procurement_chain: 'Read one cited Canadian federal procurement chain: action verdict, latest change, amendments, three-role Who block, award history and coverage. The record is public; FIN-16 proactive disclosure is never returned. MCP only: there is no HTTP route for procurement chains.' + usage,
} as const;
