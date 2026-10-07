-- ECHO domain tables (blueprint 06 section 5) plus what the slice needs, marked (+). The catalogue is shared reference data;
-- candidate relationships, curator decisions and rights holdings belong to one tenant (a label or publisher) under row-level security.
CREATE TABLE cities (id TEXT PRIMARY KEY, name TEXT NOT NULL, x DOUBLE PRECISION, y DOUBLE PRECISION);           -- (+) invented map
CREATE TABLE genres (id UUID PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT UNIQUE, parent_id UUID REFERENCES genres(id),
  origin_city TEXT REFERENCES cities(id), emerged_year INT);                                                       -- (+) slug, origin, year
CREATE TABLE labels (id UUID PRIMARY KEY, name TEXT NOT NULL, organization_id UUID REFERENCES organizations(id)); -- (+) rights holders
CREATE TABLE artists (id UUID PRIMARY KEY, name TEXT NOT NULL, country_code TEXT, start_year INT, metadata JSONB);
CREATE TABLE tracks (
  id UUID PRIMARY KEY, title TEXT NOT NULL, primary_artist_id UUID REFERENCES artists(id), release_date DATE, duration_ms INT,
  fingerprint TEXT, metadata JSONB,
  label_id UUID REFERENCES labels(id),          -- (+)
  genre_id UUID REFERENCES genres(id),          -- (+)
  preview_start_s INT NOT NULL DEFAULT 30,      -- (+) the only window served without rights
  n INT UNIQUE NOT NULL                          -- (+) catalogue position = fingerprint reference number
);
CREATE INDEX tracks_artist ON tracks (primary_artist_id);
CREATE INDEX tracks_title_trgm ON tracks (lower(title));
CREATE TABLE track_relationships (
  id UUID PRIMARY KEY,
  source_track_id UUID REFERENCES tracks(id), target_track_id UUID REFERENCES tracks(id),
  relation_type TEXT CHECK (relation_type IN ('sampled','remixed','interpolated','covered','influenced')),
  start_ms INT, end_ms INT, confidence DOUBLE PRECISION, verified BOOLEAN DEFAULT FALSE
);
CREATE INDEX rel_source ON track_relationships (source_track_id);
CREATE INDEX rel_target ON track_relationships (target_track_id);
CREATE TABLE artist_genres (artist_id UUID REFERENCES artists(id), genre_id UUID REFERENCES genres(id), weight DOUBLE PRECISION, PRIMARY KEY (artist_id, genre_id));

-- (+) fingerprint candidates per tenant workspace, and the curator's decision on each
CREATE TABLE relationship_candidates (
  id TEXT NOT NULL, tenant_id UUID NOT NULL REFERENCES organizations(id),
  source_track_id UUID REFERENCES tracks(id), target_track_id UUID REFERENCES tracks(id),
  score DOUBLE PRECISION, lift DOUBLE PRECISION, at_s DOUBLE PRECISION, source_offset_s DOUBLE PRECISION, windows INT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected')),
  decided_by TEXT, decided_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'echo_app') THEN CREATE ROLE echo_app LOGIN PASSWORD 'app-dev-only'; END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO echo_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO echo_app;
REVOKE UPDATE, DELETE ON audit_log FROM echo_app;
DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['relationship_candidates','audit_log','idempotency_keys'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant'', true), '''')::uuid)', t);
  END LOOP;
END $$;
