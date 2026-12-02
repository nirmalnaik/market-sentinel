import { z } from 'zod';
import { OllamaError } from './ollama-client.js';
import type { ChatMessage, ChatRequest, ChatResponse, InferenceMetrics } from './ollama-client.js';

export interface Attempt {
  metrics: InferenceMetrics;
  jsonParsed: boolean;
  schemaValid: boolean;
  error: string | null;
}
export interface StructuredResult<T> { data: T; attempts: Attempt[] }
export class StructuredOutputError extends Error {
  constructor(public readonly attempts: Attempt[]) {
    super('Structured output failed');
  }
}

export async function structuredOutput<T>(
  client: { chat(request: ChatRequest): Promise<ChatResponse> },
  schema: z.ZodType<T>, messages: ChatMessage[],
): Promise<StructuredResult<T>> {
  const format = z.toJSONSchema(schema);
  const attempts: Attempt[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    let response: ChatResponse;
    try {
      response = await client.chat({ format, messages: attempt === 0 ? messages : [
        ...messages, { role: 'user', content: 'The previous output was invalid. Return only one JSON object matching the provided schema. Do not guess missing information.' },
      ] });
    } catch (error) {
      if (!(error instanceof OllamaError)) throw error;
      attempts.push({ metrics: error.metrics, jsonParsed: false, schemaValid: false, error: error.code });
      throw new StructuredOutputError(attempts);
    }
    const entry: Attempt = { metrics: response.metrics, jsonParsed: false, schemaValid: false, error: null };
    attempts.push(entry);
    let parsed: unknown;
    try { parsed = JSON.parse(response.message.content); entry.jsonParsed = true; }
    catch { entry.error = 'INVALID_JSON'; continue; }
    const result = schema.safeParse(parsed);
    if (!result.success) { entry.error = 'SCHEMA_VIOLATION'; continue; }
    entry.schemaValid = true;
    return { data: result.data, attempts };
  }
  throw new StructuredOutputError(attempts);
}
