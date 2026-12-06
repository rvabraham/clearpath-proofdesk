ALTER TABLE team_documents ADD COLUMN storage TEXT NOT NULL DEFAULT 'r2' CHECK (storage IN ('d1', 'r2'));

CREATE INDEX team_documents_storage_team ON team_documents(storage, team_id);

CREATE TABLE team_document_chunks (
  document_id TEXT NOT NULL REFERENCES team_documents(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND 7),
  bytes BLOB NOT NULL CHECK (length(bytes) BETWEEN 1 AND 524288),
  PRIMARY KEY (document_id, ordinal)
) STRICT, WITHOUT ROWID;

-- Metadata is inserted before its chunks in one D1 batch. It counts against
-- the quota within that transaction and other transactions cannot see a partial upload.
CREATE TRIGGER team_documents_d1_quota BEFORE INSERT ON team_documents WHEN NEW.storage = 'd1'
BEGIN
  SELECT RAISE(ABORT, 'd1_document_file_limit') WHERE NEW.size > 4194304;
  SELECT RAISE(ABORT, 'd1_document_team_quota') WHERE EXISTS (
    SELECT COUNT(*) FROM team_documents WHERE storage = 'd1' AND team_id = NEW.team_id
      HAVING COUNT(*) >= 30 OR COALESCE(SUM(size), 0) + NEW.size > 16777216
  );
  SELECT RAISE(ABORT, 'd1_document_global_quota') WHERE EXISTS (
    SELECT COUNT(*) FROM team_documents WHERE storage = 'd1'
      HAVING COUNT(*) >= 300 OR COALESCE(SUM(size), 0) + NEW.size > 83886080
  );
END;

CREATE TRIGGER team_document_chunk_layout BEFORE INSERT ON team_document_chunks
BEGIN
  SELECT RAISE(ABORT, 'd1_document_invalid_chunk')
    WHERE NOT EXISTS (
      SELECT 1 FROM team_documents WHERE id = NEW.document_id AND storage = 'd1'
        AND NEW.ordinal * 524288 < size
        AND length(NEW.bytes) = MIN(524288, size - NEW.ordinal * 524288)
    );
END;
