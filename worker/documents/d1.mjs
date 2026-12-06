import { documentChecksum } from "../../src/documents/formats.mjs";

export const MAX_D1_DOCUMENT_BYTES = 4 * 1024 * 1024;
export const D1_DOCUMENT_CHUNK_BYTES = 512 * 1024;
const hexBytes = Array.from({ length: 256 }, (_, value) => value.toString(16).padStart(2, "0"));

function toHex(bytes) {
  if (typeof bytes.toHex === "function") return bytes.toHex();
  const parts = [];
  for (let start = 0; start < bytes.length; start += 4096) {
    const end = Math.min(start + 4096, bytes.length);
    let part = "";
    for (let i = start; i < end; i += 1) part += hexBytes[bytes[i]];
    parts.push(part);
  }
  return parts.join("");
}

function nibble(code) {
  return code <= 57 ? code - 48 : code - 55;
}

export async function storeD1Document(db, document, bytes, access) {
  const { id, teamId, name, mime, sha256 } = document;
  const statements = [db.prepare(
    `INSERT INTO team_documents (id, team_id, name, mime, size, sha256, created_at, storage)
     SELECT ?, ?, ?, ?, ?, ?, ?, 'd1' WHERE ${access.predicate}`,
  ).bind(id, teamId, name, mime, bytes.length, sha256, Date.now(), ...access.params())];

  for (let at = 0; at < bytes.length; at += D1_DOCUMENT_CHUNK_BYTES) {
    statements.push(db.prepare(
      `INSERT INTO team_document_chunks (document_id, ordinal, bytes)
       SELECT id, ?, unhex(?) FROM team_documents WHERE id = ? AND team_id = ? AND storage = 'd1'`,
    ).bind(at / D1_DOCUMENT_CHUNK_BYTES, toHex(bytes.subarray(at, at + D1_DOCUMENT_CHUNK_BYTES)), id, teamId));
  }

  let result;
  try {
    result = await db.batch(statements);
  } catch (error) {
    if (String(error?.message).includes("d1_document_team_quota")) return "team_quota";
    if (String(error?.message).includes("d1_document_global_quota")) return "global_quota";
    throw error;
  }
  return result[0].meta.changes === 1 ? "saved" : "forbidden";
}

export async function readD1Document(db, document, teamId, access) {
  const { id, size, sha256 } = document;
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_D1_DOCUMENT_BYTES) return null;
  const { results } = await db.prepare(
    `SELECT c.ordinal, hex(c.bytes) AS hex FROM team_document_chunks c
     JOIN team_documents d ON d.id = c.document_id
     WHERE d.id = ? AND d.team_id = ? AND d.storage = 'd1' AND ${access.predicate}
     ORDER BY c.ordinal LIMIT 9`,
  ).bind(id, teamId, ...access.params()).all();

  if (results.length !== Math.ceil(size / D1_DOCUMENT_CHUNK_BYTES)) return null;
  const bytes = new Uint8Array(size);
  for (const [ordinal, chunk] of results.entries()) {
    const start = ordinal * D1_DOCUMENT_CHUNK_BYTES;
    const count = Math.min(D1_DOCUMENT_CHUNK_BYTES, size - start);
    if (chunk.ordinal !== ordinal || chunk.hex.length !== count * 2) return null;
    // SQLite hex() produces uppercase hex from the BLOB, avoiding large JSON byte arrays.
    if (typeof Uint8Array.fromHex === "function") {
      bytes.set(Uint8Array.fromHex(chunk.hex), start);
    } else {
      for (let i = 0; i < count; i += 1) {
        bytes[start + i] = (nibble(chunk.hex.charCodeAt(i * 2)) << 4) | nibble(chunk.hex.charCodeAt(i * 2 + 1));
      }
    }
  }
  return await documentChecksum(bytes) === sha256 ? bytes : null;
}
