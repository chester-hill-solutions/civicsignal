-- Start authority. Global flags stay in pipeline_flags: starts_enabled is
-- the master gate and kill_switch is the emergency stop (an absent row reads
-- as off). A family starts only when the master is on, the global kill switch
-- is off, and its own row is enabled with its kill switch off. No family row
-- means no start: enabling a family is always explicit.
CREATE TABLE family_flags (
  family TEXT PRIMARY KEY,
  starts_enabled INTEGER NOT NULL DEFAULT 0 CHECK (starts_enabled IN (0, 1)),
  kill_switch INTEGER NOT NULL DEFAULT 0 CHECK (kill_switch IN (0, 1)),
  updated_at TEXT NOT NULL
);
INSERT INTO pipeline_flags (name, value) VALUES ('kill_switch', '0')
  ON CONFLICT(name) DO NOTHING;
