import {
  DOCUMENT_ID, DOCUMENT_MIMES, MAX_DOCUMENT_BYTES, documentChecksum, isRasterDocument,
} from "../../src/documents/formats.mjs";
import { teamMembershipParams, teamMembershipPredicate } from "../auth/session.mjs";

const path = "/api/workspace/documents";
const maxTeamBytes = 50 * 1024 * 1024;
const maxTeamDocuments = 30;
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
};

function bad(status, code, message, extraHeaders = {}) {
  return Response.json({ error: { code, message } }, { status, headers: { ...headers, ...extraHeaders } });
}

export function documentRoute(pathname) {
  if (pathname === path) return { method: "POST" };
  if (pathname.startsWith(`${path}/`)) return { method: "GET", id: pathname.slice(path.length + 1) };
  return null;
}

function nameFrom(request) {
  try {
    const name = decodeURIComponent(request.headers.get("X-Document-Name") ?? "").trim();
    if (name && name.length <= 180 && !/[\/\\\p{Cc}\p{Cf}]/u.test(name) && name !== "." && name !== "..") return name;
  } catch {
    // Invalid URI encoding.
  }
  return null;
}

function looksLike(bytes, mime) {
  const ascii = (at, value) => [...value].every((char, i) => bytes[at + i] === char.charCodeAt(0));
  switch (mime) {
    case "application/pdf":
      return /^%PDF-\d\.\d(?:\r|\n)/.test(new TextDecoder().decode(bytes.subarray(0, 16)))
        && /%%EOF[\t\f\r\n ]*$/.test(new TextDecoder().decode(bytes.subarray(-1024)));
    case "image/png":
      return bytes.length >= 45 && bytes[0] === 0x89 && ascii(1, "PNG\r\n\x1a\n")
        && ascii(12, "IHDR") && ascii(bytes.length - 8, "IEND");
    case "image/jpeg":
      return bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
        && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
    case "image/webp":
      return bytes.length >= 20 && ascii(0, "RIFF") && ascii(8, "WEBP")
        && (ascii(12, "VP8 ") || ascii(12, "VP8L") || ascii(12, "VP8X"))
        && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true) === bytes.length - 8;
    case "text/plain":
      try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        return Boolean(text.trim()) && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text);
      } catch {
        return false;
      }
    default:
      return false;
  }
}

async function readBytes(request) {
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_DOCUMENT_BYTES) {
        // Don't wait for cancellation to complete before returning a 413.
        void reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  } finally {
    reader.releaseLock();
  }
}

function originalKey(teamId, id) {
  return `originals/${teamId}/${id}`;
}

export async function getWorkspaceDocument(db, teamId, id) {
  if (typeof id !== "string" || !DOCUMENT_ID.test(id) || !DOCUMENT_ID.test(teamId ?? "")) return null;
  return db.prepare("SELECT id, name, mime, size, sha256 FROM team_documents WHERE team_id = ? AND id = ?")
    .bind(teamId, id).first();
}

export function getDocumentMetadata(env, teamId, documentId) {
  return getWorkspaceDocument(env.DB, teamId, documentId);
}

function tooLarge() {
  return bad(413, "document_too_large", "Choose a file no larger than 10 MiB.");
}

const uploadRoles = ["admin", "submitter"];

async function upload(request, db, bucket, teamId, member) {
  const mime = request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  const name = nameFrom(request);
  const sha256 = request.headers.get("X-Document-SHA256");
  if (!DOCUMENT_MIMES.includes(mime)) {
    return bad(415, "unsupported_document_type", "Upload a PDF, PNG, JPEG, WebP, or UTF-8 text file.");
  }
  if (!name || !/^[a-f0-9]{64}$/.test(sha256 ?? "") || !request.body) {
    return bad(400, "invalid_document", "Provide a valid file name, checksum, and file bytes.");
  }
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null && Number(contentLength) > MAX_DOCUMENT_BYTES) return tooLarge();
  let bytes;
  try {
    bytes = await readBytes(request);
  } catch {
    return bad(400, "invalid_document", "The upload did not finish. Select the file and retry.");
  }
  if (!bytes) return tooLarge();
  if (!bytes.length || (contentLength !== null && Number(contentLength) !== bytes.length)) {
    return bad(400, "invalid_document", "No complete file was received.");
  }
  if (!looksLike(bytes, mime)) return bad(415, "invalid_document_type", "The file bytes do not match the selected type.");
  if (await documentChecksum(bytes) !== sha256) {
    return bad(422, "document_checksum_mismatch", "The file changed during upload. Select it again.");
  }

  const id = crypto.randomUUID();
  const objectKey = originalKey(teamId, id);
  const stored = await bucket.put(objectKey, bytes, { sha256, onlyIf: { etagDoesNotMatch: "*" } });
  if (!stored) throw new Error("Could not create immutable original");
  // Publish the metadata only after R2 accepted the complete original; enforce the quota in the insert.
  // An unknown DB result is not safe to roll back in R2 because the metadata might have committed.
  const result = await db.prepare(
    `INSERT INTO team_documents (id, team_id, name, mime, size, sha256, created_at) `
      + "SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT COUNT(*) FROM team_documents "
      + `WHERE team_id = ? HAVING COUNT(*) < ? AND COALESCE(SUM(size), 0) + ? <= ?) AND ${teamMembershipPredicate}`,
  ).bind(id, teamId, name, mime, bytes.length, sha256, Date.now(), teamId, maxTeamDocuments, bytes.length, maxTeamBytes,
    ...teamMembershipParams(member, uploadRoles)).run();
  if (result.meta.changes !== 1) {
    await bucket.delete(objectKey);
    const allowed = await db.prepare(`SELECT 1 AS ok WHERE ${teamMembershipPredicate}`)
      .bind(...teamMembershipParams(member, uploadRoles)).first();
    if (!allowed) return bad(403, "document_upload_forbidden", "Your team access changed. Sign in and try again.");
    return bad(422, "document_quota_reached", "This team has reached its original-file storage limit.");
  }
  return Response.json({
    document: { id, name, mime, size: bytes.length, sha256 },
    url: `${path}/${id}?teamId=${encodeURIComponent(teamId)}`,
  }, { status: 201, headers });
}

async function download(db, bucket, teamId, id, preview) {
  const document = await getWorkspaceDocument(db, teamId, id);
  if (!document) return bad(404, "document_not_found", "Original file not found.");
  if (preview && !isRasterDocument(document.mime)) {
    return bad(415, "inline_preview_unavailable", "Open this file in the workspace viewer or download it.");
  }
  const object = await bucket.get(originalKey(teamId, id));
  if (!object?.body || object.size !== document.size) {
    return bad(503, "document_unavailable", "The original file is not currently available.");
  }
  const mode = preview ? "inline" : "attachment";
  const encodedName = encodeURIComponent(document.name)
    .replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(object.body, { headers: {
    ...headers,
    "Content-Type": document.mime === "text/plain" ? "text/plain; charset=utf-8" : document.mime,
    "Content-Length": String(document.size),
    "Content-Disposition": `${mode}; filename*=UTF-8''${encodedName}`,
    "Content-Security-Policy": "sandbox; default-src 'none'",
  } });
}

// Only the authenticated team router can supply teamId. This helper does not read it from the URL.
export async function handleDocumentRequest(request, env, teamId, { db = env.DB, member, canUpload = false } = {}) {
  const url = new URL(request.url);
  const route = documentRoute(url.pathname);
  if (!route) return bad(404, "not_found", "API route not found.");
  if (request.method !== route.method) {
    return bad(405, "method_not_allowed", "Method not allowed.", { Allow: route.method });
  }
  if (!DOCUMENT_ID.test(teamId ?? "")) return bad(401, "session_required", "Open an authenticated team workspace.");
  if (route.method === "POST") {
    const origin = request.headers.get("Origin");
    if (origin !== url.origin) {
      return bad(403, "origin_not_allowed", "Upload files from the workspace.");
    }
    if (!canUpload || member?.teamId !== teamId || !uploadRoles.includes(member.role)) {
      return bad(403, "document_upload_forbidden", "Your team role cannot upload originals.");
    }
  }
  if (!env.DOCUMENTS) {
    return bad(503, "document_storage_unavailable", "Original-file storage is not available. You can still paste a source excerpt.");
  }
  return route.method === "POST"
    ? upload(request, db, env.DOCUMENTS, teamId, member)
    : download(db, env.DOCUMENTS, teamId, route.id, url.searchParams.get("preview") === "1");
}
