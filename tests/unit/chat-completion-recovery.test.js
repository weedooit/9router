import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from "vitest";

const master = randomBytes(32).toString("hex");
const token = randomBytes(32).toString("hex");
const other = randomBytes(32).toString("hex");
const payload = { model: "openai/test", messages: [{ role: "user", content: "private input" }] };
const exact = '{ "id": "chatcmpl-original", "choices": [{"message":{"content":"private answer"}}] }\n';
let submit, recover, db, tempDir, purgeExpiredChatResponses;

function request(method, body = payload, key = token, id = "odoo:123") {
  const route = "http://localhost/v1/chat/completions";
  return new Request(method === "POST" ? route : route + "/recovery", {
    method, headers: { Authorization: `Bearer ${key}`, "Idempotency-Key": id, "Content-Type": "application/json" },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });
}

function result(status = 200) {
  return new Response(exact, { status, headers: { "Content-Type": "application/json", "Retry-After": "9", "Set-Cookie": "never-retain" } });
}

beforeAll(async () => {
  tempDir = mkdtempSync(path.join(tmpdir(), "9router-chat-recovery-"));
  vi.stubEnv("DATA_DIR", tempDir);
  vi.stubEnv("NINEROUTER_CHAT_RECOVERY_KEY", master);
  ({ submitRecoverableChat: submit, recoverChatCompletion: recover } = await import("@/sse/handlers/chatRecovery.js"));
  ({ purgeExpiredChatResponses } = await import("@/lib/db/repos/chatRecoveryRepo.js"));
  db = await (await import("@/lib/db/driver.js")).getAdapter();
  for (const [id, key] of [["owner", token], ["other", other]]) {
    db.run("INSERT INTO apiKeys (id,key,isActive,createdAt) VALUES (?,?,1,?)", [id, key, new Date().toISOString()]);
  }
});

beforeEach(() => {
  db.run("DELETE FROM chatRecovery");
  db.run("UPDATE apiKeys SET isActive = 1, accessRestricted = 0, accessAllow = NULL");
});

afterAll(() => {
  db?.close();
  delete globalThis._dbAdapter;
  vi.unstubAllEnvs();
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

describe("recoverable Chat Completions", () => {
  it("claims once, scopes a pending operation, and replays the exact response", async () => {
    let started, finish;
    const reserved = new Promise(resolve => { started = resolve; });
    const gate = new Promise(resolve => { finish = resolve; });
    const dispatch = vi.fn(async (detached, raw) => {
      expect(detached.signal.aborted).toBe(false);
      expect(await detached.json()).toEqual({ ...payload, stream: false });
      expect(raw.headers).not.toHaveProperty("authorization");
      expect(raw.private).toBe(true);
      started();
      await gate;
      return result();
    });
    const first = submit(request("POST"), dispatch);
    await reserved;
    const duplicate = await submit(request("POST", { messages: payload.messages, stream: false, model: payload.model }), dispatch);
    expect(duplicate.status).toBe(202);
    expect(duplicate.headers.get("Retry-After")).toBe("5");
    expect((await recover(request("GET"))).status).toBe(202);
    expect((await recover(request("GET", null, other))).status).toBe(404);
    const conflict = await submit(request("POST", { ...payload, temperature: 0 }), dispatch);
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error.code).toBe("idempotency_conflict");
    finish();
    for (const response of [await first, await recover(request("GET")), await submit(request("POST"), dispatch)]) {
      expect(response.status).toBe(200);
      expect(response.headers.get("X-9Router-Recovery-State")).toBe("completed");
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.headers.get("Retry-After")).toBe("9");
      expect(response.headers.has("Set-Cookie")).toBe(false);
      expect(await response.text()).toBe(exact);
    }
    expect(dispatch).toHaveBeenCalledTimes(1);
    const persisted = db.get("SELECT * FROM chatRecovery");
    const stored = JSON.stringify({ ...persisted, result: Buffer.from(persisted.result).toString("utf8") });
    for (const text of [token, "odoo:123", "private input", "private answer"]) expect(stored).not.toContain(text);
  });

  it("keeps the original upstream HTTP error separate from a recovery error", async () => {
    const dispatch = vi.fn(async () => result(404));
    const one = await submit(request("POST"), dispatch);
    const two = await recover(request("GET"));
    expect(one.status).toBe(404);
    expect(two.status).toBe(404);
    expect(two.headers.get("X-9Router-Recovery-State")).toBe("completed");
    expect(await one.text()).toBe(await two.text());
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("retains fallback timing without sharing private upstream errors with another request or backup", async () => {
    const { getProviderCredentials, markAccountUnavailable } = await import("@/sse/services/auth.js");
    const { createProviderConnection, getProviderConnectionById } = await import("@/lib/db/repos/connectionsRepo.js");
    const { backupDbLite } = await import("@/lib/db/backup.js");
    const connection = await createProviderConnection({ provider: "github", authType: "apikey", name: "test" });
    const marker = "invoice-private-fixture-314";
    const providerError = `You've reached your additional usage limit for your plan: ${marker}`;
    const dispatch = vi.fn(async () => {
      const fallback = await markAccountUnavailable(connection.id, 402, providerError, "github", "test");
      expect(fallback.shouldFallback).toBe(true);
      return new Response(JSON.stringify({ error: providerError }), { status: 402, headers: { "Content-Type": "application/json" } });
    });
    const response = await submit(request("POST"), dispatch);
    expect(response.status).toBe(402);
    expect(await (await recover(request("GET"))).json()).toEqual({ error: providerError });
    const stored = await getProviderConnectionById(connection.id);
    expect(stored).toMatchObject({ testStatus: "unavailable", errorCode: 402, lastError: "Provider error" });
    expect(Date.parse(stored.modelLock___all)).toBeGreaterThan(Date.now());
    const next = await getProviderCredentials("github", null, "test");
    expect(next).toMatchObject({ allRateLimited: true, lastError: "Provider error" });
    expect(readFileSync(backupDbLite(db, tempDir)).includes(Buffer.from(marker))).toBe(false);
    expect(dispatch).toHaveBeenCalledTimes(1);

    await markAccountUnavailable(connection.id, 502, "ordinary provider failure", "github", "test");
    expect((await getProviderConnectionById(connection.id)).lastError).toBe("ordinary provider failure");
  });

  it("keeps PXPIPE metrics while excluding free-form plugin output on private requests", async () => {
    const { appendPxpipeEvent, readPxpipeEvents, getPxpipeStats } = await import("@/lib/pxpipe/events.js");
    const marker = "invoice-private-plugin-fixture";
    await submit(request("POST"), async () => {
      appendPxpipeEvent({ provider: "openai", model: "test", applied: false, reason: marker, detail: marker, durationMs: 17, originalChars: marker });
      appendPxpipeEvent({ applied: false, reason: "transform_error", detail: marker });
      appendPxpipeEvent({ applied: true, reason: "applied", tokensBeforeEst: 40, tokensAfterEst: 10, tokensSavedEst: 30 });
      return result();
    });
    await vi.waitFor(() => expect(readPxpipeEvents()).toHaveLength(3));
    expect(getPxpipeStats().windows.all).toMatchObject({ requests: 3, compressed: 1, bypassed: 1, errors: 1, tokensSavedEst: 30 });
    expect(readPxpipeEvents()).toContainEqual(expect.objectContaining({ applied: false, reason: "skipped", durationMs: 17 }));
    expect(readFileSync(path.join(tempDir, "pxpipe", "events.jsonl"), "utf8")).not.toContain(marker);
    appendPxpipeEvent({ applied: false, reason: "ordinary", detail: "ordinary plugin message" });
    await vi.waitFor(() => expect(readPxpipeEvents()).toEqual(expect.arrayContaining([expect.objectContaining({ detail: "ordinary plugin message" })])));
  });

  it("rechecks current key activity and model access before reading confidential output", async () => {
    const dispatch = vi.fn(async () => result());
    await submit(request("POST"), dispatch);
    db.run("UPDATE apiKeys SET accessRestricted = 1, accessAllow = '[]' WHERE id='owner'");
    expect((await recover(request("GET"))).status).toBe(403);
    db.run("UPDATE apiKeys SET isActive=0 WHERE id='owner'");
    expect((await recover(request("GET"))).status).toBe(401);
    expect((await submit(request("POST"), dispatch)).status).toBe(401);
    expect((await recover(request("GET", null, "invalid"))).status).toBe(401);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("keeps independent application keys with the same client identifier separate", async () => {
    const a = vi.fn(async () => result(200));
    const b = vi.fn(async () => result(400));
    expect((await submit(request("POST"), a)).status).toBe(200);
    expect((await submit(request("POST", payload, other), b)).status).toBe(400);
    expect((await recover(request("GET", null, other))).status).toBe(400);
    expect((await recover(request("GET"))).status).toBe(200);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it("holds uncertain, corrupt or oversized results without a second dispatch", async () => {
    const dispatch = vi.fn().mockRejectedValueOnce(new Error("transport outcome unknown"));
    const tooLarge = vi.fn(async () => new Response("x".repeat(4 * 1024 * 1024 + 1), { headers: { "Content-Type": "application/json" } }));
    for (const [id, handler] of [["interrupted", dispatch], ["oversized", tooLarge]]) {
      const first = await submit(request("POST", payload, token, id), handler);
      expect(first.status).toBe(409);
      expect((await first.json()).error.code).toBe("recovery_indeterminate");
      expect((await submit(request("POST", payload, token, id), handler)).status).toBe(409);
      expect(handler).toHaveBeenCalledTimes(1);
    }
    const once = vi.fn(async () => result());
    await submit(request("POST"), once);
    db.run("UPDATE chatRecovery SET result = zeroblob(45) WHERE state='completed'");
    expect((await recover(request("GET"))).status).toBe(409);
    expect((await submit(request("POST"), once)).status).toBe(409);
    expect(once).toHaveBeenCalledTimes(1);
  });

  it("expires results, erases stored payloads, then forgets old claims", async () => {
    const dispatch = vi.fn(async () => result());
    await submit(request("POST"), dispatch);
    db.run("UPDATE chatRecovery SET expiresAt = 0");
    expect((await recover(request("GET"))).status).toBe(410);
    expect((await submit(request("POST"), dispatch)).status).toBe(410);
    purgeExpiredChatResponses(db);
    expect(db.get("SELECT state, result, fingerprint FROM chatRecovery")).toMatchObject({ state: "expired", result: null, fingerprint: null });
    db.run("UPDATE chatRecovery SET forgetAt = 0");
    purgeExpiredChatResponses(db);
    expect((await recover(request("GET"))).status).toBe(404);
    expect(db.get("SELECT COUNT(*) n FROM chatRecovery").n).toBe(0);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("rejects unsupported or unconfigured requests before dispatch", async () => {
    const dispatch = vi.fn(async () => result());
    expect((await submit(request("POST", { ...payload, stream: true }), dispatch)).status).toBe(400);
    expect((await submit(request("POST", payload, token, "spaces in key"), dispatch)).status).toBe(400);
    expect((await recover(request("GET", null, token, ""))).status).toBe(400);
    vi.stubEnv("NINEROUTER_CHAT_RECOVERY_KEY", "");
    try {
      expect((await submit(request("POST"), dispatch)).status).toBe(503);
    } finally {
      vi.stubEnv("NINEROUTER_CHAT_RECOVERY_KEY", master);
    }
    expect(dispatch).not.toHaveBeenCalled();
    expect(db.get("SELECT COUNT(*) n FROM chatRecovery").n).toBe(0);
  });
});
