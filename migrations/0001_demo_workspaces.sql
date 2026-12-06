CREATE TABLE demo_workspaces (
  id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  state_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  share_token_hash TEXT UNIQUE
) STRICT;

CREATE TABLE demo_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES demo_workspaces(id) ON DELETE CASCADE
) STRICT;

CREATE INDEX demo_sessions_workspace ON demo_sessions(workspace_id);
