import { LLMSettings } from '../types';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface OllamaModelInfo {
  name: string;
  size: number;
  parameterSize?: string;
}

export async function listOllamaModels(baseUrl: string): Promise<{
  online: boolean;
  models: OllamaModelInfo[];
  error?: string;
}> {
  const cleanUrl = (baseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`${cleanUrl}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      return { online: false, models: [], error: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as any;
    const models: OllamaModelInfo[] = Array.isArray(data?.models)
      ? data.models.map((m: any) => ({
          name: String(m.name || m.model || ''),
          size: Number(m.size || 0),
          parameterSize: m.details?.parameter_size ? String(m.details.parameter_size) : undefined,
        }))
      : [];
    return { online: true, models };
  } catch (err: any) {
    return { online: false, models: [], error: err?.message || 'Cannot connect to Ollama' };
  }
}

export function extractJsonFromText<T = any>(raw: string): T {
  const trimmed = raw.trim();
  // Strip markdown code fences if present
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    // Fallback: locate first { ... } or [ ... ]
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error('Failed to parse JSON from LLM response');
  }
}

export async function callLLMJson<T = any>(
  settings: LLMSettings,
  messages: ChatMessage[],
  options?: { temperature?: number; timeoutMs?: number }
): Promise<T> {
  const temperature = options?.temperature ?? 0.3;
  const timeoutMs = options?.timeoutMs ?? 45000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (settings.provider === 'ollama') {
      const base = (settings.ollamaBaseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '');
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: settings.ollamaModel || 'qwen2.5:7b',
          messages,
          stream: false,
          format: 'json',
          options: {
            temperature,
            num_predict: 2048,
          },
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Ollama error (${res.status}): ${text.slice(0, 200)}`);
      }
      const data = (await res.json()) as any;
      const content = data?.message?.content;
      if (typeof content !== 'string' || !content.trim()) {
        throw new Error('Empty response from Ollama');
      }
      return extractJsonFromText<T>(content);
    } else {
      const base = (settings.apiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: settings.apiModel || 'gpt-4o-mini',
          messages,
          temperature,
          response_format: { type: 'json_object' },
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`API error (${res.status}): ${text.slice(0, 200)}`);
      }
      const data = (await res.json()) as any;
      const content = data?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) {
        throw new Error('Empty response from API');
      }
      return extractJsonFromText<T>(content);
    }
  } finally {
    clearTimeout(timer);
  }
}
