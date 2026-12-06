CREATE TABLE auth_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  display_name TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE auth_credentials (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES auth_accounts(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL CHECK (counter >= 0),
  transports TEXT NOT NULL
) STRICT;

CREATE INDEX auth_credentials_user ON auth_credentials(user_id);

CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES auth_accounts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX auth_sessions_expiry ON auth_sessions(expires_at);

CREATE TABLE auth_challenges (
  id TEXT PRIMARY KEY NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('register', 'backup', 'login')),
  challenge TEXT NOT NULL,
  user_id TEXT,
  display_name TEXT,
  session_hash TEXT,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX auth_challenges_expiry ON auth_challenges(expires_at);

CREATE TABLE auth_teams (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE auth_memberships (
  team_id TEXT NOT NULL REFERENCES auth_teams(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES auth_accounts(id),
  role TEXT NOT NULL CHECK (role IN ('submitter', 'reviewer', 'admin')),
  revoked_at INTEGER,
  PRIMARY KEY (team_id, user_id)
) STRICT;

CREATE INDEX auth_memberships_user ON auth_memberships(user_id);

CREATE TABLE auth_invites (
  id TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  team_id TEXT NOT NULL REFERENCES auth_teams(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('submitter', 'reviewer', 'admin')),
  invited_by TEXT NOT NULL REFERENCES auth_accounts(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  redeemed_by TEXT REFERENCES auth_accounts(id),
  redemption_id TEXT
) STRICT;

CREATE INDEX auth_invites_team ON auth_invites(team_id);

CREATE TRIGGER auth_revoke_member_invites
AFTER UPDATE OF revoked_at ON auth_memberships
WHEN NEW.revoked_at IS NOT NULL
BEGIN
  UPDATE auth_invites SET revoked_at = NEW.revoked_at
  WHERE team_id = NEW.team_id AND invited_by = NEW.user_id
    AND revoked_at IS NULL AND redeemed_by IS NULL;
END;
