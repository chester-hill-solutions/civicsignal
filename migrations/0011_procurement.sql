-- Migration 0011 — Procurement M1 read model.
--
-- Materialised from the retained CanadaBuys replay. Safe to truncate and rebuild.
-- FIN-16 proactive rows are stored for private validation only; the public page
-- and brief omit them. Do not apply remotely until V5.6 and the user authorise release.


CREATE TABLE IF NOT EXISTS procurement_sources (
  source_url   TEXT PRIMARY KEY,
  collection   TEXT NOT NULL,
  sha256       TEXT NOT NULL,
  bytes        INTEGER NOT NULL,
  observed_at  TEXT NOT NULL,
  cadence      TEXT NOT NULL CHECK (cadence IN ('daily','weekly','quarterly','unknown'))
);

CREATE TABLE IF NOT EXISTS procurement_chains (
  chain_id              TEXT PRIMARY KEY,
  solicitation_number   TEXT,
  title_json            TEXT NOT NULL,
  stage                 TEXT NOT NULL CHECK (stage IN ('open','closing-soon','closed','awarded','cancelled','planned','unknown')),
  closing_at            TEXT,
  days_to_close         INTEGER,
  edition_order_anomaly INTEGER NOT NULL DEFAULT 0,
  edition_count         INTEGER NOT NULL,
  change_count          INTEGER NOT NULL,
  diff_state            TEXT NOT NULL,
  observation_state     TEXT NOT NULL,
  observation_note_json TEXT,
  latest_change_json    TEXT,
  action_verdict_json   TEXT NOT NULL,
  money_json            TEXT,
  organizations_json    TEXT NOT NULL,
  contract_history_json TEXT NOT NULL,
  coverage_json         TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_procurement_chains_stage ON procurement_chains (stage, closing_at);
CREATE INDEX IF NOT EXISTS idx_procurement_chains_changed ON procurement_chains (updated_at DESC);

CREATE TABLE IF NOT EXISTS procurement_chain_roles (
  chain_id      TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('buyer','contracting-authority','end-user')),
  org_id        TEXT NOT NULL,
  name_en       TEXT NOT NULL,
  name_fr       TEXT,
  resolved      INTEGER NOT NULL,
  basis         TEXT NOT NULL,
  citation_json TEXT NOT NULL,
  PRIMARY KEY (chain_id, role, org_id)
);
CREATE INDEX IF NOT EXISTS idx_procurement_chain_roles_org ON procurement_chain_roles (org_id, role);

CREATE TABLE IF NOT EXISTS procurement_chain_editions (
  chain_id         TEXT NOT NULL,
  reference_number TEXT NOT NULL,
  amendment_number TEXT NOT NULL,
  published_at     TEXT NOT NULL,
  amended_at       TEXT,
  title_en         TEXT NOT NULL,
  title_fr         TEXT,
  closing_at       TEXT,
  status_en        TEXT,
  notice_type_en   TEXT,
  notice_type_fr   TEXT,
  notice_url       TEXT,
  citation_json    TEXT NOT NULL,
  PRIMARY KEY (chain_id, reference_number, amendment_number)
);
CREATE INDEX IF NOT EXISTS idx_procurement_chain_editions_chain ON procurement_chain_editions (chain_id, published_at);

CREATE TABLE IF NOT EXISTS procurement_chain_changes (
  change_id     TEXT PRIMARY KEY,
  chain_id      TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('published','closing-date','requirement','notice-type','status','cancellation','re-tender','award')),
  field         TEXT NOT NULL,
  before_json   TEXT,
  after_json    TEXT,
  changed_at    TEXT NOT NULL,
  from_json     TEXT,
  to_json       TEXT NOT NULL,
  significance  TEXT NOT NULL CHECK (significance IN ('high','medium','low')),
  delta_days    INTEGER,
  provenance    TEXT NOT NULL CHECK (provenance IN ('buyer','publisher','our-record')),
  summary_json  TEXT NOT NULL,
  citation_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_procurement_chain_changes_chain ON procurement_chain_changes (chain_id, changed_at DESC);

CREATE TABLE IF NOT EXISTS procurement_chain_awards (
  award_id         TEXT PRIMARY KEY,
  chain_id         TEXT NOT NULL,
  contract_number  TEXT NOT NULL,
  reference_number TEXT NOT NULL,
  amendment_number TEXT NOT NULL,
  awarded_at       TEXT,
  date_anomaly     INTEGER NOT NULL DEFAULT 0,
  amount           REAL,
  currency         TEXT,
  citation_json    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_procurement_chain_awards_chain ON procurement_chain_awards (chain_id, contract_number);

CREATE TABLE IF NOT EXISTS procurement_chain_proactive (
  chain_id         TEXT NOT NULL,
  reference_number TEXT NOT NULL,
  procurement_id   TEXT NOT NULL,
  vendor_name      TEXT NOT NULL,
  contract_value   REAL,
  original_value   REAL,
  amendment_value  REAL,
  contract_date    TEXT,
  reporting_period TEXT NOT NULL,
  description_en   TEXT,
  description_fr   TEXT,
  citation_json    TEXT NOT NULL,
  PRIMARY KEY (chain_id, reference_number)
);
CREATE INDEX IF NOT EXISTS idx_procurement_chain_proactive_chain ON procurement_chain_proactive (chain_id, reporting_period);


-- Last-good pointer for the materialised read model. One row only; the
-- materialiser writes it after a complete, count-verified run.
CREATE TABLE IF NOT EXISTS procurement_materialization (
  id                   INTEGER PRIMARY KEY CHECK (id = 1),
  generation           INTEGER NOT NULL,
  as_of                TEXT NOT NULL,
  archive_sha256       TEXT NOT NULL,
  archive_observed_at  TEXT NOT NULL,
  chain_count          INTEGER NOT NULL,
  tender_count         INTEGER NOT NULL,
  award_count          INTEGER NOT NULL,
  proactive_count      INTEGER NOT NULL,
  completed_at         TEXT NOT NULL
);

