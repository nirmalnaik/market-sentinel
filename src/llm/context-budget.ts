import type { ChatMessage, ToolDefinition } from './ollama-client.js';

/** Per-execution, append-only history measurement. Never consumes cumulative usage. */
export class ContextBudget {
  private measured: { messages: string[]; definitions: string; inputTokens: number } | undefined;

  estimate(messages: ChatMessage[], tools: ToolDefinition[]) {
    const encoded = messages.map(m => JSON.stringify(m));
    const definitions = JSON.stringify(tools);
    const previous = this.measured;
    if (previous && definitions === previous.definitions && previous.messages.every((m, i) => encoded[i] === m)) {
      const added = encoded.slice(previous.messages.length);
      // Byte-level upper estimate only for new messages, plus framing margin.
      const growth = added.reduce((sum, m) => sum + Buffer.byteLength(m, 'utf8') + 32, 0);
      return { inputTokens: previous.inputTokens + growth + 128, source: 'measured_prefix' as const };
    }
    // Cold start or rewritten history: safe, deliberately conservative fallback.
    return { inputTokens: Buffer.byteLength(JSON.stringify({ messages, tools }), 'utf8') + 128, source: 'byte_fallback' as const };
  }

  observe(messages: ChatMessage[], tools: ToolDefinition[], inputTokens: number | null) {
    if (inputTokens === null || !Number.isSafeInteger(inputTokens) || inputTokens < 0) { this.measured = undefined; return; }
    this.measured = { messages: messages.map(m => JSON.stringify(m)), definitions: JSON.stringify(tools), inputTokens };
  }
}
