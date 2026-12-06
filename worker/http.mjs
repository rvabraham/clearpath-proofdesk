const requestLimit = 48 * 1024;

export function json(payload, status = 200, headers = {}) {
  return Response.json(payload, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers },
  });
}

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function invalidRequest(message) {
  return new ApiError(400, "invalid_request", message);
}

export async function readJson(request) {
  const contentType = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json" || !request.body) {
    throw invalidRequest("Send a JSON object with Content-Type: application/json.");
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > requestLimit) {
        await reader.cancel();
        throw new ApiError(413, "request_too_large", "The request is too large.");
      }
      text += decoder.decode(value, { stream: true });
    }
    const payload = JSON.parse(text + decoder.decode());
    if (payload !== null && typeof payload === "object" && !Array.isArray(payload)) return payload;
  } catch (error) {
    if (error instanceof ApiError) throw error;
  } finally {
    reader.releaseLock();
  }
  throw invalidRequest("Send a valid JSON object.");
}
