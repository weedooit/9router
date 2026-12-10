import { connect } from "node:net";
import { join } from "node:path";
import { COLAB_PROVIDER_ALIAS, STRATA_EFFORT_TIERS } from "@/shared/constants/hostedModels";

const prefix = COLAB_PROVIDER_ALIAS + "/";
const controllerSocket = process.env.HOSTED_MODELS_SOCKET || join(process.env.DATA_DIR || "/app/data", "hosted-models/control.sock");

export function queryHostedController(payload, timeout = 95000) {
  return new Promise((resolve, reject) => {
    const socket = connect({ path: controllerSocket });
    let output = "";
    const timer = setTimeout(() => socket.destroy(new Error("Colab timeout")), timeout);
    socket.setEncoding("utf8");
    socket.on("error", reject);
    socket.on("close", () => clearTimeout(timer));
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

export function withHostedMetadata(models, catalog, running) {
  const hosted = new Map((catalog?.models || []).map(model => [model.route, model]));
  return models.map(model => {
    if (!model.id.startsWith(prefix)) return model;
    const profile = hosted.get(model.id);
    const active = running?.route === model.id;
    const context = active ? running.context : profile?.context;
    const applied = catalog?.output_limit;
    const exactLimit = active && applied && profile && applied.id === profile.id &&
      (applied.context == null || applied.context === context);
    const output = exactLimit ? applied.output : profile?.settings?.[context]?.output;
    const limitsKnown = Number.isSafeInteger(context) && Number.isSafeInteger(output) &&
      output > 0 && output < context;
    const tools = profile?.tools === true;
    const {
      context_length, max_completion_tokens, max_input_tokens, max_output_tokens,
      capabilities, thinking_levels, ...base
    } = model;
    return {
      ...base,
      ...(profile?.name && { name: profile.name }),
      ...(limitsKnown && {
        context_length: context,
        max_input_tokens: context - output,
        max_completion_tokens: output,
      }),
      max_output_tokens: limitsKnown ? output : null,
      input_modalities: ["text"],
      output_modalities: ["text"],
      capabilities: {
        tools,
        tool_calling: tools,
        vision: false,
        ...(profile?.engine === "strata" && { reasoning: true, effort_tiers: STRATA_EFFORT_TIERS }),
        ...(limitsKnown && { contextWindow: context, maxOutput: output }),
      },
      hosted: {
        context_source: limitsKnown ? (active ? "active" : "configured") : "unknown",
        active,
        tools_verified: tools,
      },
    };
  });
}

async function readColabRuntime() {
  const read = async path => {
    const response = await fetch("http://127.0.0.1:11438" + path, {
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(1800),
    });
    return response.ok ? response.json() : null;
  };
  const [models, slots] = await Promise.all([read("/v1/models"), read("/slots")]);
  const id = models?.data?.find(item => item.alias_of)?.id ?? models?.data?.[0]?.id;
  const context = slots?.length === 1 ? slots[0].n_ctx : null;
  return typeof id === "string" && Number.isSafeInteger(context)
    ? { route: id.startsWith(prefix) ? id : prefix + id, context }
    : null;
}

export async function enrichHostedModels(models) {
  if (!models.some(model => model.id.startsWith(prefix))) return models;
  const [catalog, running] = await Promise.all([
    queryHostedController({ action: "catalog" }, 1800).then(result => result.data).catch(() => null),
    readColabRuntime().catch(() => null),
  ]);
  return withHostedMetadata(models, catalog, running);
}
