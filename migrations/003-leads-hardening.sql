ALTER TABLE leads ADD COLUMN consent_at TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN consent_text TEXT NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN source_ip_hash TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS notification_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL,
  channel TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK(status IN ('pending','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
);
