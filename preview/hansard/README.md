# Hansard feed preview

Bounded excerpt-only preview for the unified workspace feed. It is a dedicated
D1 database, `civicsignal-preview-hansard-45-1`, bound to the preview API as
`HANSARD_DB`. Production falls back to `CIVIC_DB`; its Hansard table remains
empty until a serving decision under D-08.

## Loaded range

- Session: 45-1
- Range: 2026-11-02 to 2026-11-27
- House: 8,844 rows (4,422 EN, 4,422 FR), 2026-11-02 to 2026-11-27
- Senate: 1,974 rows (987 EN, 987 FR), 2026-11-03 to 2026-11-26
- Total: 10,818 rows

The rows come from the latest verified `weekly/hansard/{house,senate}` R2
snapshots. Only the permitted excerpt, metadata and official transcript URL are
stored. No full speech text is imported.

## Served shape

`GET /api/workspace/feed` returns `source: "hansard"` records with the
speaker title, chamber, sitting or issue number, date, language, excerpt and
official transcript URL. Reader content state is `excerpt`. Coverage reports
`hansard: partial` with the loaded range.

The existing `/api/debates/{house,senate}` routes use the same bounded store in
this preview.
