export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_MIMES = Object.freeze(["application/pdf", "image/png", "image/jpeg", "image/webp", "text/plain"]);
export const DOCUMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function documentChecksum(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function isRasterDocument(mime) {
  return mime === "image/png" || mime === "image/jpeg" || mime === "image/webp";
}
