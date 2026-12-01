# Market Sentinel

## Project Objective

Build a local-first autonomous stock research and monitoring agent while learning agentic AI architecture and system design.

## Technology Stack

- Node.js and TypeScript
- Ollama with Qwen3 4B
- Ollama endpoint: [http://localhost:11434](http://localhost:11434)
- MCP TypeScript SDK
- SQLite
- Vitest

## Architectural Principles

- Follow a modular monolith architecture.
- Maintain clear separation of concerns.
- Keep the LLM client independent of agent logic.
- Keep MCP communication independent of business logic.
- Use deterministic code for financial calculations.
- Avoid unnecessary abstractions and design patterns.
- Do not use LangChain or LangGraph initially.
- Monitor input tokens, output tokens and inference latency for every LLM request.
- Keep context window size configurable, with an initial value of 4096 tokens.
- Include automated AI evaluations alongside traditional software tests.
- Prefer native HTTP communication with Ollama initially rather than an external SDK.

## Development Rules

- Implement only the currently requested task.
- Never proceed to the next phase without approval.
- Explain architectural decisions and important trade-offs.
- Explain newly introduced dependencies before installing them.
- Keep implementation simple, readable and maintainable.
- Do not introduce paid services or cloud infrastructure.
- Do not hardcode credentials.
- Never fabricate financial data.
- Use mock data during initial development and clearly label it.
- The application must remain read-only and must not execute trades.

## Learning Objectives

For every major component, document:

- What problem it solves.
- How it works.
- Why this approach was selected.
- Alternative approaches.
- Limitations and failure scenarios.
- How it could scale in production.

## Testing Rules

- Test critical business logic.
- Validate LLM responses and tool arguments.
- Handle malformed responses, timeouts and unavailable services.
- Do not assume LLM-generated information is correct.

## Documentation

- Keep README.md updated.
- Record architecture decisions in docs/architecture.md.
- Record limitations and alternatives in docs/trade-offs.md.
