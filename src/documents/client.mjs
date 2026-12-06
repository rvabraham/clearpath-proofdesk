import { DOCUMENT_ID, DOCUMENT_MIMES, MAX_DOCUMENT_BYTES, documentChecksum } from "./formats.mjs";

function endpoint(teamId, id, preview = false) {
  if (teamId != null && !DOCUMENT_ID.test(teamId)) throw new TypeError("Choose a team workspace first.");
  if (id !== undefined && !DOCUMENT_ID.test(id ?? "")) throw new TypeError("Invalid original file ID.");
  const params = new URLSearchParams();
  if (teamId != null) params.set("teamId", teamId);
  if (preview) params.set("preview", "1");
  return `/api/workspace/documents${id === undefined ? "" : `/${id}`}${params.size ? `?${params}` : ""}`;
}

export function documentUrl(id, { teamId, preview = false } = {}) {
  return endpoint(teamId, id, preview);
}

export function documentMime(file) {
  const type = file.type?.split(";", 1)[0].trim().toLowerCase();
  if (DOCUMENT_MIMES.includes(type)) return type;
  if (type && type !== "application/octet-stream") return null;
  return {
    pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
    webp: "image/webp", txt: "text/plain",
  }[file.name?.toLowerCase().split(".").pop()] ?? null;
}

async function requireSuccess(response) {
  if (response.ok) return response;
  const payload = await response.json().catch(() => null);
  const error = new Error(payload?.error?.message ?? "Could not access the original file.");
  error.code = payload?.error?.code ?? "document_request_failed";
  throw error;
}

export async function uploadDocument(file, { teamId } = {}) {
  const url = endpoint(teamId);
  const mime = documentMime(file);
  if (!mime) throw new TypeError("Choose a PDF, PNG, JPEG, WebP, or UTF-8 text file.");
  if (!file.size || file.size > MAX_DOCUMENT_BYTES) throw new TypeError("Choose a nonempty file no larger than 10 MiB.");
  const bytes = await file.arrayBuffer();
  const response = await requireSuccess(await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": mime,
      "X-Document-Name": encodeURIComponent(file.name),
      "X-Document-SHA256": await documentChecksum(bytes),
    },
    body: bytes,
  }));
  return response.json();
}

export async function fetchDocument(id, { teamId } = {}) {
  const response = await requireSuccess(await fetch(documentUrl(id, { teamId }), {
    credentials: "same-origin",
    cache: "no-store",
  }));
  return response.blob();
}
