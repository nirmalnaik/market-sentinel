import type { ToolDefinition } from '../llm/ollama-client.js';
import type { ToolExecution } from './registry.js';

export interface ToolProvider {
  definitions(): ToolDefinition[];
  execute(name: string, input: unknown, signal?: AbortSignal): ToolExecution | Promise<ToolExecution>;
}
