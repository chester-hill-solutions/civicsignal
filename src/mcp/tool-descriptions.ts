const usage = ' Each successful call uses one workspace unit, including an empty result.';

export const MCP_TOOL_DESCRIPTIONS = {
  brief_topic: 'Retrieve cited federal provisions in a structured evidence brief with explicit source coverage. Use when you need the brief format and its coverage report. Verify relevant sections with cite_provision.' + usage,
  statute_lookup: 'Find candidate provisions in federal statutes and regulations and return a list of matches. A former title can surface transitional provisions. Refine with the current instrument title and pass the relevant item’s extra.act and extra.section to cite_provision.' + usage,
  cite_provision: 'Retrieve an exact provision, including repealed provisions where indexed. Start here when you know the instrument and section. Supply the full official instrument title in act and the section label in section. Check the returned status and official source URL before citing it.' + usage,
  statute_changes: 'Read observed corpus additions, changes and removals in ingestion order. Pass nextAfter as the next after cursor. Returns citation and provenance metadata only. Verify when a legal change took effect against the official source.' + usage,
} as const;
