CREATE TABLE IF NOT EXISTS draft_receipts(actor TEXT NOT NULL, operation TEXT NOT NULL, apartment TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(actor,operation));
CREATE TRIGGER IF NOT EXISTS official_backup_draft_receipts_insert
BEFORE INSERT ON draft_receipts WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
CREATE TRIGGER IF NOT EXISTS official_backup_draft_receipts_update
BEFORE UPDATE ON draft_receipts WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
CREATE TRIGGER IF NOT EXISTS official_backup_draft_receipts_delete
BEFORE DELETE ON draft_receipts WHEN EXISTS (SELECT 1 FROM official_restore WHERE source_digest LIKE 'backup:%')
BEGIN SELECT RAISE(ABORT,'LT360_BACKUP_IN_PROGRESS'); END;
