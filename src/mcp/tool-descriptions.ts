const usage = ' Each successful call uses one workspace unit, including an empty result.';

export const MCP_TOOL_DESCRIPTIONS = {
  brief_topic: 'Build a structured evidence brief from cited federal provisions. Use for a research brief with a source coverage report. For a list of candidate sections, use statute_lookup. Verify relevant sections with cite_provision.' + usage,
  statute_lookup: 'Find candidate sections in federal statutes and regulations by topic. Refine with the current instrument title if a former title surfaces transitional provisions. Pass a match’s extra.act and extra.section to cite_provision for exact text.' + usage,
  cite_provision: 'Retrieve an exact provision, including repealed provisions where indexed. Start here when you know the instrument and section. Supply the full official instrument title in act and the section label in section. Check the returned status and official source URL before citing it.' + usage,
  statute_changes: 'Read observed corpus additions, changes and removals in ingestion order. Pass nextAfter as the next after cursor. Returns citation and provenance metadata only. Verify when a legal change took effect against the official source.' + usage,
  list_publication_pipelines: 'Find and count CivicSignal federal publication pipelines by exact ID, name, priority, or acquisition status. Returns a dated inventory snapshot. For queryable sources, follow the live capabilities URL in the result. Uses zero workspace units.',
} as const;
