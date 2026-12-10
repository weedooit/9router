import { describe, expect, it } from "vitest";
import { withHostedMetadata } from "@/lib/hostedModels.js";

const route = "colab-gpu/deepseek-demo";
const upstream = { id: route, context_length: 1000000, max_completion_tokens: 128000, capabilities: { tools: true } };
const profile = {
  id: "deepseek-demo", route, name: "DeepSeek Demo", context: 65536, tools: true,
  settings: { 65536: { output: 4096 }, 262144: { output: 8192 } },
};

describe("hosted Colab catalog", () => {
  it("publishes measured context and the output limit applied by the relay", () => {
    const [result] = withHostedMetadata([upstream], {
      models: [profile], output_limit: { id: profile.id, context: 262144, output: 4096 },
    }, { route, context: 262144 });
    expect(result).toMatchObject({
      name: "DeepSeek Demo", context_length: 262144, max_input_tokens: 258048,
      max_completion_tokens: 4096, max_output_tokens: 4096,
      input_modalities: ["text"], output_modalities: ["text"],
      capabilities: { tools: true, tool_calling: true, vision: false },
      hosted: { context_source: "active", active: true, tools_verified: true },
    });
  });

  it("labels an inactive preset as configured and ignores another model's applied limit", () => {
    const [result] = withHostedMetadata([upstream], {
      models: [{ ...profile, tools: false }], output_limit: { id: "another", output: 256 },
    }, { route: "colab-gpu/another", context: 8192 });
    expect(result).toMatchObject({
      context_length: 65536, max_completion_tokens: 4096, max_output_tokens: 4096,
      capabilities: { tools: false, tool_calling: false },
      hosted: { context_source: "configured", active: false, tools_verified: false },
    });
  });

  it("advertises only supported Strata reasoning tiers to discovery clients", () => {
    const [result] = withHostedMetadata([upstream], {
      models: [{ ...profile, engine: "strata", effort: "low" }],
    }, null);
    expect(result.capabilities).toMatchObject({
      reasoning: true, effort_tiers: ["none", "low", "high", "xhigh"],
    });
    const [ordinary] = withHostedMetadata([upstream], { models: [profile] }, null);
    expect(ordinary.capabilities).not.toHaveProperty("effort_tiers");
  });

  it("suppresses guesses when the controller is unavailable and keeps other providers untouched", () => {
    const other = { id: "other/model", context_length: 1000000 };
    const [hosted, unchanged] = withHostedMetadata([upstream, other], null, null);
    expect(hosted).not.toHaveProperty("context_length");
    expect(hosted).not.toHaveProperty("max_completion_tokens");
    expect(hosted.max_output_tokens).toBeNull();
    expect(hosted.capabilities.tool_calling).toBe(false);
    expect(hosted.capabilities.tools).toBe(false);
    expect(hosted.hosted.context_source).toBe("unknown");
    expect(unchanged).toBe(other);
  });
});
