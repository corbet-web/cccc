-- Compatible with SQLite 3.25+ and bindings exposing ordinary prepared statements.
-- Apply explicitly to the selected price database; no durable device specifications live here.
CREATE TABLE IF NOT EXISTS price_observations (
  observation_id TEXT PRIMARY KEY NOT NULL,
  offer_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('live', 'historical')),
  offer_identity TEXT NOT NULL,
  observation_json TEXT NOT NULL CHECK (json_valid(observation_json))
);
CREATE INDEX IF NOT EXISTS prices_offer_date ON price_observations (device_id, offer_id, origin, observed_at);
CREATE TRIGGER IF NOT EXISTS prices_offer_identity BEFORE INSERT ON price_observations
WHEN EXISTS (SELECT 1 FROM price_observations WHERE offer_id = NEW.offer_id AND offer_identity != NEW.offer_identity)
BEGIN SELECT RAISE(ABORT, 'offer identity cannot change'); END;
CREATE TRIGGER IF NOT EXISTS prices_no_update BEFORE UPDATE ON price_observations
BEGIN SELECT RAISE(ABORT, 'price observations are append-only'); END;
CREATE TRIGGER IF NOT EXISTS prices_no_delete BEFORE DELETE ON price_observations
BEGIN SELECT RAISE(ABORT, 'price observations are append-only'); END;
