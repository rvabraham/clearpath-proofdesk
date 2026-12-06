-- Reserve an unused namespace for original documents; a collision must stop migration.
INSERT INTO auth_teams (id, name, created_at)
VALUES ('00000000-0000-4000-8000-000000000001', 'Single workspace (reserved)', 0);

CREATE TABLE single_workspace (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  state_json TEXT NOT NULL
) STRICT;
