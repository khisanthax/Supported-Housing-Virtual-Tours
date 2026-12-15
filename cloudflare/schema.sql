CREATE TABLE IF NOT EXISTS draft_receipts(actor TEXT NOT NULL, operation TEXT NOT NULL, apartment TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(actor,operation));
CREATE TABLE IF NOT EXISTS photos(id TEXT PRIMARY KEY, bytes INTEGER NOT NULL, ready INTEGER NOT NULL DEFAULT 0);
CREATE TRIGGER IF NOT EXISTS photo_budget BEFORE INSERT ON photos BEGIN
  SELECT CASE WHEN NEW.bytes + COALESCE((SELECT SUM(bytes) FROM photos),0) > 400000000
    THEN RAISE(ABORT,'photo budget exceeded') END;
END;
CREATE TABLE IF NOT EXISTS versions(
  apartment TEXT NOT NULL, seq INTEGER NOT NULL, title TEXT NOT NULL, manifest TEXT NOT NULL,
  photos TEXT NOT NULL, available INTEGER NOT NULL, PRIMARY KEY(apartment,seq)
);
CREATE INDEX IF NOT EXISTS versions_available ON versions(apartment,available,seq);
CREATE TABLE IF NOT EXISTS shares(id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, salt TEXT NOT NULL,
  verifier TEXT NOT NULL, expires INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1, revoked INTEGER);
CREATE TABLE IF NOT EXISTS permissions(share TEXT NOT NULL REFERENCES shares(id), apartment TEXT NOT NULL, PRIMARY KEY(share,apartment));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, expires INTEGER NOT NULL,
  share TEXT REFERENCES shares(id), revision INTEGER);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS attempts(bucket TEXT PRIMARY KEY, count INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS apartment_visibility(apartment TEXT PRIMARY KEY, state INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS photo_age(id TEXT PRIMARY KEY, created INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS firebase_staff_accounts(
  username TEXT PRIMARY KEY,
  firebase_uid TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  role TEXT NOT NULL CHECK(role IN ('administrator','editor')),
  disabled INTEGER NOT NULL DEFAULT 0 CHECK(disabled IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS firebase_staff_sessions(
  token TEXT PRIMARY KEY,
  username TEXT NOT NULL REFERENCES firebase_staff_accounts(username),
  revision INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS firebase_staff_sessions_expiry ON firebase_staff_sessions(expires);
CREATE INDEX IF NOT EXISTS firebase_staff_sessions_account ON firebase_staff_sessions(username);

CREATE TABLE IF NOT EXISTS staff_accounts(
  username TEXT PRIMARY KEY,
  password_verifier TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('administrator','editor')),
  disabled INTEGER NOT NULL DEFAULT 0 CHECK(disabled IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS staff_sessions(
  token TEXT PRIMARY KEY,
  username TEXT NOT NULL REFERENCES staff_accounts(username),
  revision INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS staff_sessions_expiry ON staff_sessions(expires);

CREATE TABLE IF NOT EXISTS app_migrations(version INTEGER PRIMARY KEY,applied INTEGER NOT NULL);
INSERT OR IGNORE INTO app_migrations VALUES(1,CAST(strftime('%s','now') AS INTEGER)*1000);
CREATE TABLE IF NOT EXISTS staff_factors(
  username TEXT PRIMARY KEY REFERENCES staff_accounts(username),
  sealed TEXT NOT NULL, last_step INTEGER NOT NULL, codes TEXT NOT NULL, stamp TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS factor_rules(name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS factor_tickets(
  digest TEXT PRIMARY KEY, expires INTEGER NOT NULL, payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS factor_expiry ON factor_tickets(expires);
CREATE TABLE IF NOT EXISTS factor_sessions(token TEXT PRIMARY KEY);
CREATE TRIGGER IF NOT EXISTS factor_cleanup AFTER DELETE ON staff_sessions
BEGIN DELETE FROM factor_sessions WHERE token=OLD.token; END;
CREATE TRIGGER IF NOT EXISTS factor_guard BEFORE INSERT ON staff_sessions
WHEN NOT EXISTS(SELECT 1 FROM factor_sessions WHERE token=NEW.token) AND
 (EXISTS(SELECT 1 FROM staff_accounts WHERE username=NEW.username AND role='administrator')
 OR EXISTS(SELECT 1 FROM factor_rules WHERE name IN ('*',NEW.username))
 OR EXISTS(SELECT 1 FROM staff_factors WHERE username=NEW.username))
BEGIN SELECT RAISE(ABORT,'Second step required'); END;
CREATE TRIGGER IF NOT EXISTS factor_tighten AFTER INSERT ON factor_rules WHEN NEW.name='*'
BEGIN DELETE FROM staff_sessions WHERE token NOT IN (SELECT token FROM factor_sessions); END;
CREATE TRIGGER IF NOT EXISTS factor_recovery AFTER UPDATE OF password_verifier ON staff_accounts
WHEN NEW.password_verifier GLOB 'recover-v1$*' OR NEW.password_verifier=''
BEGIN
 DELETE FROM staff_factors WHERE username=NEW.username;
 DELETE FROM staff_sessions WHERE username=NEW.username;
 INSERT OR IGNORE INTO factor_rules SELECT NEW.username WHERE NEW.password_verifier<>'';
END;
