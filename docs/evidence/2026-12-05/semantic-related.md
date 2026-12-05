# Semantic related — sample and full-run evidence

Date: 2026-12-05
Scope: preview only. No production deploy, no key in git.

## Model decision

- **Chosen:** Workers AI `@cf/google/embeddinggemma-2`
- Dimensions: 768
- Context: 8,192 tokens
- Price: $0.0017 per million input tokens (154 neurons/M)
- Zero data retention: yes
- Document template: `title: {title} | text: {content}`
- Query template: `task: search result | query: {query}`

BGE-M3 and Qwen3 were sampled and are not the chosen path. They remain
available as a fallback only if the EmbeddingGemma template path fails.

## Bilingual sample

48 records: 12 committee records (6 gold, 6 distractors), 36 Hansard
speeches (16 gold, 20 distractors), balanced 28 EN / 28 FR. Six queries:
cosmetics EN/FR, privacy EN/FR, AI EN/FR.

| Model | Gold in top 5 | Gold rank notes |
|---|---|---|
| container EmbeddingGemma 2 | 6/6 | rank 1 on all six |
| Workers AI EmbeddingGemma 2 + template | 6/6 | rank 1 on all six |
| Workers AI EmbeddingGemma 2 bare | 6/6 | cosmetics EN 3, FR 4 |
| BGE-M3 | 6/6 | rank 1 on all six |
| Qwen3 Embedding 0.6B | 6/6 | AI-EN rank 2 |

The sample is directional, not a release benchmark.

## Container compatibility

- Workers AI bare vs container: mean cosine 0.853, minimum 0.590
- Workers AI template vs container: mean cosine 0.978, minimum 0.925
- Workers AI template query on container documents: 6/6 gold in top 5,
  mean top-10 overlap 0.97
- Container query on Workers AI template documents: 6/6, mean overlap 0.93

Same dimensions, retrieval-compatible, but not bit-identical. The preview
index is kept self-consistent: Workers AI template documents and Workers AI
template queries. The existing statutes 768 index is left alone and is not
mixed into this query space.

## Full corpus

| Source | Records | Chunks | Characters |
|---|---:|---:|---:|
| Committee | 34,578 | 219,401 | 680,326,879 |
| Hansard 45-1 House | 114,176 speeches | 114,176 | ~41.9M |
| Hansard 45-1 Senate | 30,210 speeches | 30,210 | ~5.5M |
| **Total** | | **363,787** | **733,467,243** |

- Chunking: 3,500-character target, 350-character overlap; short records one
  vector; record identity in `recordKey` + `chunkIndex`.
- Raw float32 storage: 363,787 × 768 × 4 = **1,117,553,664 bytes (1.04 GiB)**
  before Vectorize overhead.
- Actual input tokens: **172,906,452**; actual cost **$0.2939** at
  $0.0017/M.
- Measured on 100 real chunks: **69,552 tokens, 3.07s**. Full run took
  **2,954s (49m 14s)**, finishing at 123 chunks/s.

## Preview resources

- Index: `civicsignal-preview-related-gemma` (768, cosine)
- Metadata indexes: `recordKey`, `source`, `language`, `date`
- Checkpoint: `related-corpus/checkpoint-gemma.sqlite`
- Corpus: `related-corpus/committee-chunks.jsonl`,
  `related-corpus/hansard-chunks.jsonl`
- Job command: `bun scripts/embed-related-corpus.ts --stage all --concurrency 4`

## API and UI

- `GET /api/workspace/related` returns `mode: semantic-related`,
  `trusted: false`, coverage and excerpt-only results.
- Separate **Search related** action on the file page; not merged into
  Likely related, Passing, Dismissed or All matches.
- Same reader; existing file flags; save as a shared note with the official
  source.

## Full run (completed)

- Start: 2026-12-05 04:19:05 UTC
- Finish: 2026-12-05 05:08:20 UTC
- Elapsed: 2,954 seconds (49m 14s)
- Vectors uploaded: **363,787**
- Input tokens: **172,906,452**
- Workers AI cost: **$0.2939** at $0.0017/M
- Raw vector bytes: 1,117,553,664 (1.04 GiB)
- Index count after processing: **363,787**
- Command: `RELATED_CORPUS_DIR=/private/var/folders/f3/n5tk3w792px0vctvqjytc6t00000gn/T/opencode/related-corpus bun scripts/embed-related-corpus.ts --stage all --concurrency 4`
- Log: `/private/var/folders/f3/n5tk3w792px0vctvqjytc6t00000gn/T/opencode/related-embed.log`
- Checkpoint: `related-corpus/checkpoint-gemma.sqlite` (363,787 rows)

## Verification on the full index

The query expansion was the policy question, the watch term, the combined
query and the cosmetics synonym seed. Top-five results:

### Cosmetics question

1. Canadian Consumer Specialty Products Association brief — health-product
   regulation (0.475)
2. College of Homeopaths of Ontario brief — regulatory complaints (0.475)
3. Ontario Greenhouse Vegetable Growers brief — pesticide regulation (0.472)
4. Natasha Gonek brief — natural health products (0.471)
5. Catherine Sully brief — health (0.471)

No cosmetics-specific record appears in the top five. The semantic path
returns adjacent health-product regulation, which is why it stays untrusted
and separate; exact-term work remains the deterministic feed's job.

### cosmetic term

1. Canadian Dermatology Association brief (0.354)
2. French Hansard speech, 2025-11-17 (0.340)
3. Canadian Health Food Association brief (0.337)
4. Marion Sampson brief (0.333)
5. English Hansard petition, 2026-03-11 (0.331)

### cosmetics term

1. Canadian Dermatology Association brief (0.349)
2. English Hansard petition, 2026-03-11 (0.339)
3. Canadian Health Food Association brief (0.335)
4. Marion Sampson brief (0.334)
5. English Hansard evidence, 2026-02-03 (0.337)

### Privacy question

Top results are committee briefs and evidence about personal-information
protections, including the C-4/LCJC material and Health Canada follow-up
briefs (0.51-0.52).

### AI question

Top results are the committee report and evidence on "Challenges Posed by
Artificial Intelligence and its Regulation" (0.568-0.608).

The sample is directional and the full-index cosmetics check is a limitation,
not a release claim.
