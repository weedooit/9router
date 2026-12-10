import { connect } from "node:net";
import { join } from "node:path";
import { cookies } from "next/headers";
import { addCustomModel, getCustomModels } from "@/models";
import { verifyDashboardAuthToken } from "@/lib/auth/dashboardSession";
import { COLAB_PROVIDER_ALIAS } from "@/shared/constants/hostedModels";
import { getInternalHeaders } from "../models/test/ping";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const resource = process.env.HOSTED_MODELS_SOCKET || join(process.env.DATA_DIR || "/app/data", "hosted-models/control.sock");
const routePattern = /^[a-z0-9][a-z0-9._:-]{0,79}$/;

async function isAdmin() {
  const jar = await cookies();
  return verifyDashboardAuthToken(jar.get("auth_token")?.value);
}

function controller(payload) {
  return new Promise((resolve, reject) => {
    const socket = connect({ path: resource });
    let output = "";
    socket.setEncoding("utf8");
    socket.setTimeout(95000, () => socket.destroy(new Error("Colab timeout")));
    socket.on("error", reject);
    socket.on("connect", () => socket.write(JSON.stringify(payload) + "\n"));
    socket.on("data", chunk => {
      output += chunk;
      if (output.length > 262144) socket.destroy(new Error("Invalid Colab response"));
    });
    socket.on("end", () => {
      try { resolve(JSON.parse(output)); } catch (error) { reject(error); }
    });
  });
}

function send(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function unavailable() {
  return send({ error: "Le service privé Weedoo Colab est indisponible." }, 503);
}

async function registerModel(model) {
  const entries = await getCustomModels();
  if (entries.some(entry => entry.providerAlias === COLAB_PROVIDER_ALIAS && entry.id === model.id && entry.type === "llm")) return;
  await addCustomModel({ providerAlias: COLAB_PROVIDER_ALIAS, id: model.id, name: model.name,
    caps: { tools: model.tools === true, vision: false } });
}

export async function GET(request) {
  if (!await isAdmin()) return send({ error: "Connecte-toi au tableau de bord 9Router." }, 401);
  const action = new URL(request.url).searchParams.has("metrics") ? "metrics" : "status";
  try {
    const result = await controller({ action });
    return send(result.data ?? { error: result.error }, result.status ?? 200);
  } catch { return unavailable(); }
}

async function testModel(data, signal) {
  if (typeof data.id !== "string" || !routePattern.test(data.id) || typeof data.prompt !== "string" ||
      !data.prompt.trim() || data.prompt.length > 4000) {
    return send({ error: "Message ou modèle invalide." }, 400);
  }
  const model = COLAB_PROVIDER_ALIAS + "/" + data.id;
  const status = await controller({ action: "status" });
  if (status.data?.active?.route !== model || status.data?.operation?.running) {
    return send({ error: "Ce modèle doit être actif pour lancer le test." }, 409);
  }
  const headers = await getInternalHeaders();
  const response = await fetch("http://127.0.0.1:" + (process.env.PORT || "20128") + "/api/v1/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify({ model, stream: true, max_tokens: 256,
      messages: [{ role: "user", content: data.prompt.trim() }] }),
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
  });
  if (!response.ok || !response.headers.get("content-type")?.includes("text/event-stream")) {
    return send({ error: `Le test via 9Router a échoué (HTTP ${response.status}).` }, 502);
  }
  return new Response(response.body, { headers: { "Content-Type": "text/event-stream",
    "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}

export async function POST(request) {
  if (!await isAdmin()) return send({ error: "Connexion administrateur requise." }, 401);
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
      !request.headers.get("content-type")?.startsWith("application/json")) {
    return send({ error: "Requête de gestion invalide." }, 403);
  }
  const data = await request.json().catch(() => null);
  if (!data || !["add", "start", "stop", "stop-all", "resume", "test", "register", "edit", "preflight", "benchmark"].includes(data.action)) {
    return send({ error: "Action inconnue." }, 400);
  }
  try {
    if (data.action === "test") return await testModel(data, request.signal);
    if (JSON.stringify(data).length > 4096) return send({ error: "Requête trop longue." }, 400);
    if (data.action === "start" || data.action === "register") {
      const snapshot = await controller({ action: "status" });
      const model = snapshot.data?.models.find(model => model.id === data.id);
      if (!model) return send({ error: "Modèle Colab introuvable." }, 404);
      if (data.action === "start" && !model.contexts.includes(data.context)) {
        return send({ error: "Contexte incompatible avec ce profil." }, 400);
      }
      await registerModel(model);
      if (data.action === "register") return send({ accepted: true });
    }
    const result = await controller(data);
    if (data.action === "add" && result.data?.id) {
      // The profile is already durable. A failed catalogue sync can be retried
      // from the model card without importing it again.
      try { await registerModel({ id: result.data.id, name: data.name }); }
      catch { return send({ ...result.data, warning: "Profil ajouté. Réessaie son inscription depuis la fiche." }); }
    }
    return send(result.data ?? { error: result.error }, result.status ?? 200);
  } catch { return unavailable(); }
}
