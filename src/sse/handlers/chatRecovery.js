import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { getAdapter } from "@/lib/db/driver.js";
import { getApiKeyByKey } from "@/lib/db/repos/apiKeysRepo.js";
import { finishRecovery, getRecovery, PENDING_MS, reserveRecovery } from "@/lib/db/repos/chatRecoveryRepo.js";
import { privateInference } from "@/lib/privateInference.js";
import { extractApiKey } from "../services/auth.js";
import { enforceKeyAccess, getKeyAccessContext } from "../services/keyAccess.js";
import { stripModelContextMarker } from "open-sse/utils/modelMarkers.js";
import { upstreamResponseHeaders } from "open-sse/utils/upstreamHeaders.js";

const MAX_RESULT_BYTES = 4 * 1024 * 1024;
const RECOVERY_HEADERS = {
  "Cache-Control": "no-store",
  "X-9Router-Recovery": "v1",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "X-9Router-Recovery, X-9Router-Recovery-State, Retry-After",
};

function control(status, code, message) {
  return Response.json({ error: { code, message } }, {
    status, headers: { ...RECOVERY_HEADERS, "X-9Router-Recovery-State": code },
  });
}

function uncertain() {
  return control(409, "recovery_indeterminate", "The original outcome is uncertain. This request will not be dispatched again.");
}

function unavailable() {
  return control(503, "recovery_unavailable", "Durable chat recovery is unavailable.");
}

async function getContext(request) {
  const token = extractApiKey(request);
  const record = token && await getApiKeyByKey(token);
  if (!record?.isActive) return control(401, "invalid_api_key", "An active application API key is required.");
  const clientId = request.headers.get("Idempotency-Key");
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(clientId ?? "")) {
    return control(400, "invalid_idempotency_key", "Idempotency-Key must contain 1 to 128 ASCII letters, digits, dots, colons, underscores or hyphens.");
  }

  const master = process.env.NINEROUTER_CHAT_RECOVERY_KEY;
  const db = await getAdapter();
  // sql.js buffers writes and cannot atomically coordinate multiple processes.
  if (!/^[a-fA-F0-9]{64}$/.test(master ?? "") || db.driver === "sql.js") return unavailable();

  // Keep lookup stable if the server's encryption secret is accidentally changed.
  // The API bearer and the client identifier never enter the recovery table.
  const id = createHash("sha256").update(JSON.stringify([record.id, token, clientId])).digest("hex");
  const derive = purpose => createHmac("sha256", Buffer.from(master, "hex")).update(purpose).update(id).digest();
  return { id, db, keyId: record.id, token, resultKey: derive("result:"), fingerprintKey: derive("request:") };
}

function fingerprint(body, key) {
  const canonical = JSON.stringify(body, (_, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]]));
  });
  return createHmac("sha256", key).update(canonical).digest("hex");
}

function encrypt(result, ctx) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", ctx.resultKey, iv);
  cipher.setAAD(Buffer.from(ctx.id, "hex"));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(result), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

function decrypt(blob, ctx) {
  const bytes = Buffer.from(blob);
  const decipher = createDecipheriv("aes-256-gcm", ctx.resultKey, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(ctx.id, "hex"));
  decipher.setAuthTag(bytes.subarray(12, 28));
  const plaintext = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
  return JSON.parse(plaintext.toString("utf8"));
}

function completed(result) {
  return new Response(Buffer.from(result.body, "base64"), {
    status: result.status,
    headers: { ...result.headers, ...RECOVERY_HEADERS, "X-9Router-Recovery-State": "completed" },
  });
}

async function readRecord(request, ctx, row, requestFingerprint = null) {
  if (!row) return control(404, "recovery_not_found", "No recoverable request exists for this application key and identifier.");
  if (row.state === "expired") return control(410, "recovery_expired", "The response retention period has elapsed.");
  if (requestFingerprint && row.fingerprint !== requestFingerprint) {
    return control(409, "idempotency_conflict", "This identifier was already used for a different request.");
  }
  if (row.state === "pending" && Date.now() - row.startedAt < PENDING_MS) {
    return Response.json({ status: "pending" }, {
      status: 202, headers: { ...RECOVERY_HEADERS, "X-9Router-Recovery-State": "pending", "Retry-After": "5" },
    });
  }
  if (row.state !== "completed") return uncertain();
  let result;
  try { result = decrypt(row.result, ctx); } catch { return uncertain(); }
  // Access to a model may have been removed since the request was accepted.
  const denied = await enforceKeyAccess(await getKeyAccessContext(request), result.model);
  if (denied) return control(403, "model_access_denied", "This key no longer has access to the requested model.");
  return completed(result);
}

export async function recoverChatCompletion(request) {
  try {
    const ctx = await getContext(request);
    if (ctx instanceof Response) return ctx;
    return await readRecord(request, ctx, getRecovery(ctx.db, ctx.id));
  } catch { return unavailable(); }
}

export async function submitRecoverableChat(request, handleChat) {
  try {
    const ctx = await getContext(request);
    if (ctx instanceof Response) return ctx;
    let body;
    try { body = await request.json(); } catch { return control(400, "invalid_request", "A JSON request is required."); }
    if (!body || typeof body.model !== "string" || !body.model || (body.stream !== undefined && body.stream !== false)) {
      return control(400, "invalid_request", "Recoverable chat requires a model and a non-streaming request.");
    }
    body.stream = false;
    const model = stripModelContextMarker(body.model).model;
    const denied = await enforceKeyAccess(await getKeyAccessContext(request), model);
    if (denied) return control(403, "model_access_denied", "This key cannot use the requested model.");
    const signature = fingerprint(body, ctx.fingerprintKey);
    const reservation = reserveRecovery(ctx.db, ctx.id, signature);
    if (!reservation.claim) return await readRecord(request, ctx, reservation.row, signature);

    try {
      // The socket belongs to the client. Once SQLite owns the request, a
      // client disconnect must not cancel provider execution or result storage.
      const endpoint = new URL(request.url);
      endpoint.search = "";
      const headers = { "content-type": "application/json", accept: "application/json" };
      const detached = new Request(endpoint, {
        method: "POST", headers: { ...headers, authorization: `Bearer ${ctx.token}` }, body: JSON.stringify(body),
      });
      const raw = { endpoint: endpoint.pathname, headers, body, private: true };
      const response = await privateInference.run(ctx.keyId, () => handleChat(detached, raw));
      const contentType = response.headers.get("content-type") || "";
      if (!contentType.toLowerCase().includes("application/json")) throw new Error("Unsupported response type");
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > MAX_RESULT_BYTES) throw new Error("Response exceeds retention limit");
      const result = {
        model, status: response.status, body: bytes.toString("base64"),
        headers: { "content-type": contentType, ...upstreamResponseHeaders(response.headers) },
      };
      if (!finishRecovery(ctx.db, ctx.id, reservation.claim, encrypt(result, ctx))) return uncertain();
      return completed(result);
    } catch {
      // No retry, even when the process lost the response after dispatch.
      try { finishRecovery(ctx.db, ctx.id, reservation.claim, null); } catch { /* The durable claim still blocks dispatch. */ }
      return uncertain();
    }
  } catch { return unavailable(); }
}
