export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest { messages: ChatMessage[] }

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
  message: ChatMessage;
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
      if (!request || !Array.isArray(request.messages) || request.messages.length === 0 ||
          !request.messages.every(m => record(m) && ['system', 'user', 'assistant'].includes(String(m.role)) && typeof m.content === 'string')) {
        throw fail('INVALID_REQUEST');
      }
      const response = await fetch(new URL('/api/chat', this.config.baseUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.config.model,
          messages: request.messages.map(({ role, content }) => ({ role, content })),
          stream: false, think: false,
          options: { num_ctx: this.config.contextWindow, temperature: this.config.temperature },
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
      metrics.estimatedContextUtilization = (body.prompt_eval_count + body.eval_count) / this.config.contextWindow;
      metrics.tokensPerSecond = body.eval_duration > 0 ? body.eval_count / (body.eval_duration / 1e9) : null;
      metrics.success = true;
      return { model: body.model, message: { role: 'assistant', content: body.message.content }, metrics };
    } catch (error) {
      if (controller.signal.aborted) throw fail('TIMEOUT');
      if (error instanceof OllamaError) throw error;
      throw fail('UNAVAILABLE');
    } finally {
      clearTimeout(timer);
      metrics.totalLatencyMs = performance.now() - started;
    }
  }
}
