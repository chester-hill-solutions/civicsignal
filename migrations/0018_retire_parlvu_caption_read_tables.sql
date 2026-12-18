-- Migration 0018 - retire the 0017 public-caption read tables.
--
-- 0017 created parlvu_caption_track and parlvu_caption_segment in this
-- database. Nothing ever wrote them: the capture service landed its own store
-- in a separate database (`CAPTIONS_DB`: caption_run / caption_segment) and
-- the public caption surface now reads that store directly.
--
-- The tables are deliberately left in place rather than dropped. They are
-- empty, dropping them is irreversible, and a rollback to the previous Home
-- version would read them again. A DROP TABLE belongs in a later, deliberate
-- cleanup once the previous public version is out of the rollback window.
--
-- Retired: parlvu_caption_track, parlvu_caption_segment.
-- Authoritative: CAPTIONS_DB.caption_run, CAPTIONS_DB.caption_segment.
-- The R2 bucket `civicsignal-parlvu-captions` and the old PARLVU_CAPTIONS
-- binding are retired too; the public surface regenerates WebVTT from D1.

-- No DDL on purpose. This migration records the decision and advances the
-- applied-migration marker so 0017 is never mistaken for an active store.
SELECT 1;
