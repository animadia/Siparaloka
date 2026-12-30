-- Siparaloka Knowledge Base Phase 1
-- Canonical metadata stays in D1; source files are stored only when rights permit.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS kb_sources (
  source_id TEXT PRIMARY KEY,
  canonical_url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  publisher TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('official_primary','personal_primary','editorial_secondary','academic','community_public','data_aggregator')),
  publisher_domain TEXT NOT NULL,
  author TEXT,
  language TEXT NOT NULL,
  published_at TEXT,
  event_date TEXT,
  discovered_at TEXT NOT NULL,
  last_checked_at TEXT NOT NULL,
  access_status TEXT NOT NULL CHECK (access_status IN ('public','limited','login_required','unavailable')),
  rights_status TEXT NOT NULL CHECK (rights_status IN ('unknown','metadata_only','summary_allowed','short_quote_allowed','licensed_copy','restricted')),
  allowed_usage_json TEXT NOT NULL DEFAULT '[]',
  content_fingerprint TEXT,
  notes TEXT,
  is_example INTEGER NOT NULL DEFAULT 0 CHECK (is_example IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kb_topics (
  topic_id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  description TEXT NOT NULL,
  domain TEXT NOT NULL,
  parent_slug TEXT,
  is_example INTEGER NOT NULL DEFAULT 0 CHECK (is_example IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (parent_slug) REFERENCES kb_topics(slug) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS kb_documents (
  document_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  document_type TEXT NOT NULL,
  primary_domain TEXT NOT NULL,
  language TEXT NOT NULL,
  summary TEXT NOT NULL,
  curated_content TEXT NOT NULL DEFAULT '',
  canonical_source_id TEXT NOT NULL,
  published_at TEXT,
  event_date_json TEXT,
  collected_at TEXT NOT NULL,
  last_checked_at TEXT NOT NULL,
  next_check_at TEXT,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('unverified','needs_review','verified','disputed','rejected')),
  publication_status TEXT NOT NULL CHECK (publication_status IN ('draft','published','archived')),
  content_rights TEXT NOT NULL CHECK (content_rights IN ('metadata_and_summary_only','short_quotes_permitted','licensed_copy','external_link_only','restricted')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  notes TEXT,
  is_example INTEGER NOT NULL DEFAULT 0 CHECK (is_example IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (canonical_source_id) REFERENCES kb_sources(source_id) ON DELETE RESTRICT,
  CHECK (publication_status <> 'published' OR verification_status = 'verified'),
  CHECK (is_example = 0 OR publication_status <> 'published')
);

CREATE TABLE IF NOT EXISTS kb_document_sources (
  document_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  relation TEXT NOT NULL DEFAULT 'supporting',
  PRIMARY KEY (document_id, source_id),
  FOREIGN KEY (document_id) REFERENCES kb_documents(document_id) ON DELETE CASCADE,
  FOREIGN KEY (source_id) REFERENCES kb_sources(source_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS kb_document_topics (
  document_id TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  PRIMARY KEY (document_id, topic_id),
  FOREIGN KEY (document_id) REFERENCES kb_documents(document_id) ON DELETE CASCADE,
  FOREIGN KEY (topic_id) REFERENCES kb_topics(topic_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS kb_entity_links (
  document_id TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('film','ip','person','organization','event','platform','other')),
  entity_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  relation TEXT NOT NULL,
  PRIMARY KEY (document_id, entity_type, entity_id, relation),
  FOREIGN KEY (document_id) REFERENCES kb_documents(document_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS kb_claims (
  claim_id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  claim_type TEXT NOT NULL CHECK (claim_type IN ('fact','opinion','interpretation','forecast','metric','disputed_claim')),
  claim_text TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('unverified','needs_review','verified','disputed','rejected')),
  extracted_at TEXT NOT NULL,
  is_example INTEGER NOT NULL DEFAULT 0 CHECK (is_example IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (document_id) REFERENCES kb_documents(document_id) ON DELETE CASCADE,
  CHECK (is_example = 0 OR status <> 'verified')
);

CREATE TABLE IF NOT EXISTS kb_claim_sources (
  claim_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  locator TEXT,
  evidence_note TEXT NOT NULL,
  PRIMARY KEY (claim_id, source_id, evidence_note),
  FOREIGN KEY (claim_id) REFERENCES kb_claims(claim_id) ON DELETE CASCADE,
  FOREIGN KEY (source_id) REFERENCES kb_sources(source_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS kb_quotes (
  quote_id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  speaker_name TEXT NOT NULL,
  speaker_role TEXT,
  quote_text TEXT NOT NULL CHECK (length(quote_text) <= 500),
  original_language TEXT NOT NULL,
  translation TEXT,
  context TEXT NOT NULL,
  quote_type TEXT NOT NULL CHECK (quote_type IN ('interview','speech','public_post','panel','publication','community_discussion','other')),
  quoted_at TEXT,
  rights_status TEXT NOT NULL CHECK (rights_status IN ('unknown','metadata_only','summary_allowed','short_quote_allowed','licensed_copy','restricted')),
  verification_status TEXT NOT NULL CHECK (verification_status IN ('unverified','needs_review','verified','disputed','rejected')),
  is_example INTEGER NOT NULL DEFAULT 0 CHECK (is_example IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (document_id) REFERENCES kb_documents(document_id) ON DELETE CASCADE,
  FOREIGN KEY (source_id) REFERENCES kb_sources(source_id) ON DELETE RESTRICT,
  CHECK (is_example = 0 OR verification_status <> 'verified')
);

CREATE TABLE IF NOT EXISTS kb_metrics (
  metric_id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('film','ip','person','organization','event','community','other')),
  entity_id TEXT,
  entity_label TEXT NOT NULL,
  metric_name TEXT NOT NULL,
  value REAL NOT NULL CHECK (value >= 0),
  unit TEXT NOT NULL,
  platform TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT,
  measured_at TEXT NOT NULL,
  source_id TEXT NOT NULL,
  methodology TEXT NOT NULL,
  comparability_note TEXT,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('unverified','needs_review','verified','disputed','rejected')),
  is_example INTEGER NOT NULL DEFAULT 0 CHECK (is_example IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (source_id) REFERENCES kb_sources(source_id) ON DELETE RESTRICT,
  CHECK (period_start IS NULL OR period_end IS NULL OR period_start <= period_end),
  CHECK (is_example = 0 OR verification_status <> 'verified')
);

CREATE TABLE IF NOT EXISTS kb_review_actions (
  review_id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  action TEXT NOT NULL,
  reviewer TEXT NOT NULL,
  reason TEXT NOT NULL,
  reviewed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kb_audit_log (
  audit_id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_kb_documents_public
  ON kb_documents(publication_status, verification_status, primary_domain, published_at);
CREATE INDEX IF NOT EXISTS idx_kb_documents_type ON kb_documents(document_type, primary_domain);
CREATE INDEX IF NOT EXISTS idx_kb_documents_updated ON kb_documents(updated_at);
CREATE INDEX IF NOT EXISTS idx_kb_sources_domain ON kb_sources(publisher_domain, source_type);
CREATE INDEX IF NOT EXISTS idx_kb_claims_document_status ON kb_claims(document_id, status);
CREATE INDEX IF NOT EXISTS idx_kb_metrics_entity_time ON kb_metrics(entity_type, entity_id, measured_at);
CREATE INDEX IF NOT EXISTS idx_kb_quotes_speaker ON kb_quotes(speaker_name);
CREATE INDEX IF NOT EXISTS idx_kb_audit_entity ON kb_audit_log(entity_type, entity_id, created_at);
