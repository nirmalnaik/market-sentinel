export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  thinking?: string;
  tool_calls?: ToolCall[];
  tool_name?: string;
}

export interface ToolCall { function: { name: string; arguments: Record<string, unknown>; index?: number }; type?: string }
export interface ToolDefinition { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }

export interface ChatRequest { messages: ChatMessage[]; format?: Record<string, unknown>; tools?: ToolDefinition[]; signal?: AbortSignal; maxOutputTokens?: number }

export interface InferenceMetrics {
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedContextUtilization: number | null;
  totalLatencyMs: number;
  tokensPerSecond: number | null;
  success: boolean;
}

export interface ChatResponse {
  model: string;
  message: ChatMessage & { thinking?: string };
  metrics: InferenceMetrics;
}

export interface OllamaConfig {
  baseUrl: string;
  model: string;
  contextWindow: number;
  temperature: number;
  timeoutMs: number;
}

export type ErrorCode = 'INVALID_REQUEST' | 'UNAVAILABLE' | 'TIMEOUT' | 'INVALID_RESPONSE' | 'MODEL_UNAVAILABLE' | 'HTTP_ERROR';

export class OllamaError extends Error {
  constructor(public readonly code: ErrorCode, public readonly metrics: InferenceMetrics, public readonly status?: number) {
    super(`Ollama request failed: ${code}`);
    this.name = 'OllamaError';
  }
}

export function readOllamaConfig(env: NodeJS.ProcessEnv = process.env): OllamaConfig {
  const config = {
    baseUrl: env.OLLAMA_BASE_URL ?? 'http://localhost:11434',
    model: env.OLLAMA_MODEL ?? 'qwen3:4b',
    contextWindow: Number(env.LLM_CONTEXT_WINDOW ?? 4096),
    temperature: Number(env.LLM_TEMPERATURE ?? 0.2),
    timeoutMs: Number(env.LLM_TIMEOUT_MS ?? 120000),
  };
  validateConfig(config);
  return config;
}

function validateConfig(config: OllamaConfig): void {
  const url = new URL(config.baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      !config.model.trim() || !Number.isSafeInteger(config.contextWindow) || config.contextWindow <= 0 ||
      !Number.isFinite(config.temperature) || config.temperature < 0 ||
      !Number.isSafeInteger(config.timeoutMs) || config.timeoutMs <= 0 || config.timeoutMs > 2147483647) {
    throw new Error('Invalid Ollama configuration');
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

// Some thinking-only templates prefill <think>, so only its closing tag
// appears on the wire. Never infer a boundary from the expected answer.
function separateThinking(content: string, thinking: unknown): ChatResponse['message'] | null {
  if (thinking !== undefined && typeof thinking !== 'string') return null;
  if (!content.includes('<think>') && !content.includes('</think>')) {
    return { role: 'assistant', content, ...(thinking !== undefined ? { thinking } : {}) };
  }
  if (thinking) return null; // Two competing reasoning sources are ambiguous.
  const parts = content.split('</think>');
  if (parts.length !== 2) return null;
  let reasoning = parts[0]!;
  const final = parts[1]!;
  if (reasoning.trimStart().startsWith('<think>')) reasoning = reasoning.trimStart().slice(7);
  if (reasoning.includes('<think>') || final.includes('<think>')) return null;
  return { role: 'assistant', content: final, thinking: reasoning };
}

export class OllamaClient {
  private readonly config: OllamaConfig;

  constructor(config: OllamaConfig = readOllamaConfig()) {
    validateConfig(config);
    this.config = { ...config };
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const started = performance.now();
    const metrics: InferenceMetrics = {
      inputTokens: null, outputTokens: null, estimatedContextUtilization: null,
      totalLatencyMs: 0, tokensPerSecond: null, success: false,
    };
    const fail = (code: ErrorCode, status?: number) => new OllamaError(code, metrics, status);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      if (request?.maxOutputTokens !== undefined && (!Number.isSafeInteger(request.maxOutputTokens) || request.maxOutputTokens <= 0 || request.maxOutputTokens >= this.config.contextWindow)) throw fail('INVALID_REQUEST');
      if (!request || !Array.isArray(request.messages) || request.messages.length === 0 ||
          !request.messages.every(m => record(m) && ['system', 'user', 'assistant', 'tool'].includes(String(m.role)) && typeof m.content === 'string')) {
        throw fail('INVALID_REQUEST');
      }
      const response = await fetch(new URL('/api/chat', this.config.baseUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: request.signal ? AbortSignal.any([controller.signal, request.signal]) : controller.signal,
        body: JSON.stringify({
          model: this.config.model,
          messages: request.messages.map(({ role, content, thinking, tool_calls, tool_name }) => ({ role, content, thinking, tool_calls, tool_name })),
          ...(request.tools ? { tools: request.tools } : {}),
          stream: false, think: false,
          ...(request.format ? { format: request.format } : {}),
          options: { num_ctx: this.config.contextWindow, temperature: this.config.temperature, ...(request.maxOutputTokens !== undefined ? { num_predict: request.maxOutputTokens } : {}) },
        }),
      });
      if (!response.ok) {
        let body: unknown;
        try { body = await response.json(); } catch { /* HTTP status remains authoritative. */ }
        const missingModel = response.status === 404 && record(body) && typeof body.error === 'string' && /model.*(not found|does not exist)/i.test(body.error);
        throw fail(missingModel ? 'MODEL_UNAVAILABLE' : 'HTTP_ERROR', response.status);
      }
      let body: unknown;
      try { body = await response.json(); } catch { throw fail('INVALID_RESPONSE'); }
      if (!record(body) || body.error !== undefined || body.done !== true || typeof body.model !== 'string' || !body.model.trim() ||
          !record(body.message) || body.message.role !== 'assistant' || typeof body.message.content !== 'string' ||
          !count(body.prompt_eval_count) || !count(body.eval_count) || !count(body.eval_duration)) {
        throw fail('INVALID_RESPONSE');
      }
      metrics.inputTokens = body.prompt_eval_count;
      metrics.outputTokens = body.eval_count;
      if (request.maxOutputTokens !== undefined && (body.done_reason === 'length' || body.eval_count >= request.maxOutputTokens)) throw fail('INVALID_RESPONSE');
      const message = separateThinking(body.message.content, body.message.thinking);
      if (!message) throw fail('INVALID_RESPONSE');
      if (body.message.tool_calls !== undefined) {
        const calls = body.message.tool_calls;
        if (!Array.isArray(calls) || !calls.every(c => record(c) && record(c.function) &&
          typeof c.function.name === 'string' && c.function.name.length > 0 && record(c.function.arguments) && !Array.isArray(c.function.arguments))) throw fail('INVALID_RESPONSE');
        message.tool_calls = calls as ToolCall[];
      }
      metrics.inputTokens = body.prompt_eval_count;
      metrics.outputTokens = body.eval_count;
      metrics.estimatedContextUtilization = (body.prompt_eval_count + body.eval_count) / this.config.contextWindow;
      metrics.tokensPerSecond = body.eval_duration > 0 ? body.eval_count / (body.eval_duration / 1e9) : null;
      metrics.success = true;
      return { model: body.model, message, metrics };
    } catch (error) {
      if (controller.signal.aborted || request.signal?.aborted) throw fail('TIMEOUT');
      if (error instanceof OllamaError) throw error;
      throw fail('UNAVAILABLE');
    } finally {
      clearTimeout(timer);
      metrics.totalLatencyMs = performance.now() - started;
    }
  }
}
