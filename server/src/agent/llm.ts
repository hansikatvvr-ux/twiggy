import { config } from '../config.js';

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export interface LlmResponse {
  text: string;
  toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  usage: { promptTokens: number; completionTokens: number; totalTokens: number; costUsd: number };
  provider: string;
  model: string;
}

export interface ActiveLlmConfig {
  provider: 'gemini' | 'openai' | 'groq' | 'openrouter' | 'fallback';
  model: string;
  baseUrl: string;
  apiKey: string;
  inputCostPer1M: number;
  outputCostPer1M: number;
}

export function resolveActiveLlm(override?: { provider?: string; apiKey?: string; model?: string }): ActiveLlmConfig {
  const pref = (override?.provider || config.llm.provider || '').toLowerCase().trim();
  const customKey = override?.apiKey?.trim();

  const geminiKey = pref === 'gemini' && customKey ? customKey : config.llm.geminiApiKey;
  const openaiKey = pref === 'openai' && customKey ? customKey : config.llm.openaiApiKey;
  const groqKey = pref === 'groq' && customKey ? customKey : config.llm.groqApiKey;
  const openrouterKey = pref === 'openrouter' && customKey ? customKey : config.llm.openrouterApiKey;

  const makeGemini = (): ActiveLlmConfig => ({
    provider: 'gemini',
    model: (pref === 'gemini' && override?.model) || config.llm.geminiModel,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    apiKey: geminiKey,
    inputCostPer1M: 0.15,
    outputCostPer1M: 0.6,
  });

  const makeOpenAI = (): ActiveLlmConfig => ({
    provider: 'openai',
    model: (pref === 'openai' && override?.model) || config.llm.openaiModel,
    baseUrl: 'https://api.openai.com/v1',
    apiKey: openaiKey,
    inputCostPer1M: 0.15,
    outputCostPer1M: 0.6,
  });

  const makeGroq = (): ActiveLlmConfig => ({
    provider: 'groq',
    model: (pref === 'groq' && override?.model) || config.llm.groqModel,
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKey: groqKey,
    inputCostPer1M: 0.59,
    outputCostPer1M: 0.79,
  });

  const makeOpenRouter = (): ActiveLlmConfig => ({
    provider: 'openrouter',
    model: (pref === 'openrouter' && override?.model) || config.llm.openrouterModel,
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: openrouterKey,
    inputCostPer1M: 0.15,
    outputCostPer1M: 0.6,
  });

  if (pref === 'fallback') {
    return { provider: 'fallback', model: 'deterministic-nlu-v1', baseUrl: '', apiKey: '', inputCostPer1M: 0, outputCostPer1M: 0 };
  }
  if (pref === 'gemini' && geminiKey) return makeGemini();
  if (pref === 'openai' && openaiKey) return makeOpenAI();
  if (pref === 'groq' && groqKey) return makeGroq();
  if (pref === 'openrouter' && openrouterKey) return makeOpenRouter();

  if (geminiKey) return makeGemini();
  if (openaiKey) return makeOpenAI();
  if (groqKey) return makeGroq();
  if (openrouterKey) return makeOpenRouter();

  return { provider: 'fallback', model: 'deterministic-nlu-v1', baseUrl: '', apiKey: '', inputCostPer1M: 0, outputCostPer1M: 0 };
}

/**
 * Recursively strips JSON Schema metadata fields that Gemini's OpenAI-compatible
 * endpoint rejects (e.g. "$schema", "$id", and "additionalProperties").
 */
export function sanitizeToolSchemaForLlm(
  schema: unknown,
  provider?: ActiveLlmConfig['provider'],
): Record<string, unknown> {
  const dropKeys = new Set(['$schema', '$id', '$comment']);
  if (!provider || provider === 'gemini') {
    dropKeys.add('additionalProperties');
  }

  function clean(node: unknown): unknown {
    if (Array.isArray(node)) {
      return node.map(clean);
    }
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (dropKeys.has(k)) continue;
        out[k] = clean(v);
      }
      return out;
    }
    return node;
  }

  const cleaned = clean(schema);
  if (cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned)) {
    return cleaned as Record<string, unknown>;
  }
  return { type: 'object', properties: {} };
}

export async function callOpenAiCompatLlm(
  llmCfg: ActiveLlmConfig,
  messages: LlmMessage[],
  tools: LlmToolDefinition[],
): Promise<LlmResponse> {
  const res = await fetch(`${llmCfg.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${llmCfg.apiKey}`,
    },
    body: JSON.stringify({
      model: llmCfg.model,
      temperature: 0.2,
      messages,
      tools: tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: sanitizeToolSchemaForLlm(t.parameters, llmCfg.provider),
        },
      })),
      tool_choice: 'auto',
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`LLM API error (${llmCfg.provider} ${res.status}): ${body.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null;
        tool_calls?: Array<{
          id: string;
          function: { name: string; arguments: string };
        }>;
      };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };

  const msg = data.choices?.[0]?.message;
  const toolCalls = (msg?.tool_calls || []).map((tc) => {
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(tc.function.arguments || '{}');
    } catch {
      args = {};
    }
    return { id: tc.id, name: tc.function.name, args };
  });

  const promptTokens = data.usage?.prompt_tokens || 0;
  const completionTokens = data.usage?.completion_tokens || 0;
  const totalTokens = data.usage?.total_tokens || promptTokens + completionTokens;
  const costUsd =
    (promptTokens / 1_000_000) * llmCfg.inputCostPer1M +
    (completionTokens / 1_000_000) * llmCfg.outputCostPer1M;

  return {
    text: msg?.content || '',
    toolCalls,
    usage: { promptTokens, completionTokens, totalTokens, costUsd },
    provider: llmCfg.provider,
    model: llmCfg.model,
  };
}
