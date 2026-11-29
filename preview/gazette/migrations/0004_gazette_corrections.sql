CREATE TABLE IF NOT EXISTS gazette_corrections (
  registration_number TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  PRIMARY KEY (registration_number, issue_date)
);
