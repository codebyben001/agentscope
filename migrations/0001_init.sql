-- Trace metadata lives in D1. Payloads larger than the inline limit are stored in R2.

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  FOREIGN KEY (project_id) REFERENCES projects (id)
);

CREATE TABLE IF NOT EXISTS traces (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  service_name TEXT,
  agent_name TEXT,
  conversation_id TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  span_count INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cost_micro_usd INTEGER,
  cost_complete INTEGER NOT NULL,
  error_message TEXT,
  demo INTEGER NOT NULL DEFAULT 0,
  price_version TEXT,
  FOREIGN KEY (project_id) REFERENCES projects (id)
);

CREATE INDEX IF NOT EXISTS idx_traces_demo_started ON traces (demo, started_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_traces_project_started ON traces (project_id, started_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS spans (
  trace_id TEXT NOT NULL,
  id TEXT NOT NULL,
  parent_span_id TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  operation TEXT,
  status TEXT NOT NULL,
  provider TEXT,
  request_model TEXT,
  response_model TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cache_read_tokens INTEGER,
  reasoning_tokens INTEGER,
  cost_micro_usd INTEGER,
  price_version TEXT,
  finish_reasons TEXT,
  tool_name TEXT,
  agent_name TEXT,
  error_message TEXT,
  attributes_json TEXT,
  input_inline TEXT,
  output_inline TEXT,
  input_r2_key TEXT,
  output_r2_key TEXT,
  PRIMARY KEY (trace_id, id),
  FOREIGN KEY (trace_id) REFERENCES traces (id)
);

CREATE INDEX IF NOT EXISTS idx_spans_trace_time ON spans (trace_id, started_at, id);
CREATE INDEX IF NOT EXISTS idx_spans_model ON spans (request_model);

INSERT OR IGNORE INTO projects (id, name, created_at) VALUES ('proj_demo', 'demo', 0);
