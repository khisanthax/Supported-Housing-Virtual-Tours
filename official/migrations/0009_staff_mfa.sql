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
DELETE FROM staff_sessions WHERE username IN (SELECT username FROM staff_accounts WHERE role='administrator');
CREATE TRIGGER IF NOT EXISTS official_backup_staff_factors_insert
BEFORE INSERT ON staff_factors WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
CREATE TRIGGER IF NOT EXISTS official_backup_staff_factors_update
BEFORE UPDATE ON staff_factors WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
CREATE TRIGGER IF NOT EXISTS official_backup_staff_factors_delete
BEFORE DELETE ON staff_factors WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
CREATE TRIGGER IF NOT EXISTS official_backup_factor_rules_insert
BEFORE INSERT ON factor_rules WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
CREATE TRIGGER IF NOT EXISTS official_backup_factor_rules_update
BEFORE UPDATE ON factor_rules WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
CREATE TRIGGER IF NOT EXISTS official_backup_factor_rules_delete
BEFORE DELETE ON factor_rules WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
CREATE TRIGGER IF NOT EXISTS official_backup_factor_tickets_insert
BEFORE INSERT ON factor_tickets WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
CREATE TRIGGER IF NOT EXISTS official_backup_factor_tickets_update
BEFORE UPDATE ON factor_tickets WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
CREATE TRIGGER IF NOT EXISTS official_backup_factor_tickets_delete
BEFORE DELETE ON factor_tickets WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
CREATE TRIGGER IF NOT EXISTS official_backup_factor_sessions_insert
BEFORE INSERT ON factor_sessions WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
CREATE TRIGGER IF NOT EXISTS official_backup_factor_sessions_update
BEFORE UPDATE ON factor_sessions WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
CREATE TRIGGER IF NOT EXISTS official_backup_factor_sessions_delete
BEFORE DELETE ON factor_sessions WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
