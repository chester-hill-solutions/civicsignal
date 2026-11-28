export const MCP_TOOL_DESCRIPTIONS = {
  brief_topic: 'Retrieve cited federal statute provisions and explicit coverage. Use the results to identify relevant sections, then verify each provision you rely on with cite_provision.',
  statute_lookup: 'Search federal statutes and regulations by topic and optional keywords. Searches using a former title can surface transitional or related provisions. Refine the search with the current instrument title and confirm the relevant section with cite_provision.',
  cite_provision: 'Retrieve an exact provision, including repealed provisions where indexed. Start here when you know the instrument and section. Supply the full official instrument title in act and the section label in section. Check the returned status and official source URL before citing it.',
  statute_changes: 'Read observed corpus additions, changes and removals in ingestion order. Pass nextAfter as the next after cursor. Returns citation and provenance metadata only. Verify when a legal change took effect against the official source.',
} as const;
