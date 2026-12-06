CREATE TABLE team_workspaces (
  team_id TEXT PRIMARY KEY NOT NULL REFERENCES auth_teams(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  state_json TEXT NOT NULL
) STRICT;
