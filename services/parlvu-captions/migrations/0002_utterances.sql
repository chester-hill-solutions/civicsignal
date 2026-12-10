-- Cue-level text for the WebVTT and the reader's segment view. The full ASR
-- payload stays in R2 (content-addressed); this column is the small, hot copy.
ALTER TABLE caption_segment ADD COLUMN utterances_json TEXT;
