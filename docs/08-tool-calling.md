# Phase 3: Native tool calling

Tool calling lets the model request a named application function with structured arguments. It is a request, not executable code and not permission to perform arbitrary actions. This phase supplies only deterministic, read-only mock fixtures, never actual stock quotes or news.

## Lifecycle and boundaries

1. The application sends user text and registry definitions to Ollama `/api/chat` using native `tools`.
2. Ollama returns an assistant message with `tool_calls`; content can be empty. The client validates call envelopes and retains the assistant calls and separate thinking field for replay.
3. The application looks up each name in a Map, validates arguments with a strict Zod schema, and executes registered handlers sequentially. Only AAPL, MSFT and NVDA are accepted. Missing, extra or unsupported arguments are rejected, never coerced to a supported symbol.
4. The complete assistant message and named tool-role results are appended in order. Errors are returned as safe tool results too.
5. A second LLM request, without tool definitions, asks for the final answer using the same conversation. Further tool requests are rejected, not executed. If the initial response asks for clarification or refuses a request without tools, there is no second request.

At most eight initial calls and two LLM calls are allowed. There is no autonomous loop. Each execution records name, validated arguments (null for rejected input), status and elapsed time. Each LLM call retains its metrics; totals and end-to-end latency include the complete flow. Unknown token usage stays null. Prompts and reasoning are not logged by the flow. The live evaluation prints only fixed test inputs' final responses and metrics.

## Design decisions

The LLM selects tools because it can map language to available functions. The application executes them because deterministic code must enforce registration, schema validation and permissions. The registry is the authority even when the model ignores instructions. Zod validates untrusted arguments before any handler runs; a model-generated shell command or function name cannot execute code. All handlers return `mock: true` and constant synthetic fixtures. Price fixtures (101.25, 202.50, 303.75 USD) are deliberately synthetic, not historical observations. Profiles and headlines are synthetic too.

Native tool calling describes model-facing functions and transports tool requests within chat. MCP is a separate protocol for discovering and invoking capabilities across process boundaries. These are complementary concepts, not substitutes. No MCP client/server is needed for three in-process functions. An SDK or orchestration framework would add dependencies without helping this bounded flow.

## Risks, limitations and scaling

Prompt instructions are not a security boundary. The registry blocks unregistered operations, but cannot prove that a registered read matches user intent. Future sensitive tools would need independent authorization. Tool-result prompt injection, hallucinated final summaries, context truncation, and argument omissions remain risks. No financial output is verified by an external source. Handler exceptions are sanitized. This synchronous registry is deliberately limited to local fixtures; network tools would require asynchronous deadlines, cancellation, output schemas and size limits. Production concurrency, quotas, audit retention and stricter output grounding are deferred.

The evaluation uses exact tool multisets and symbol arguments, fixed expected facts and mock labeling, plus clarification/refusal patterns. It checks selected facts, not every possible false statement or semantic paraphrase. Strict fact-string checks can reject correct paraphrases; passing checks is not a general truthfulness guarantee. Failed assertions remain failed and the script exits nonzero.

## Preserved learning outcomes

Earlier unit tests remain in the suite. Thinking-only Qwen templates can emit reasoning in content despite `think: false`; explicit boundary separation remains, without claiming it disables inference. Phase 2 demonstrated that 100% schema validity does not imply semantic accuracy (83.3% symbol accuracy and 50% complete-record accuracy). Those historical results remain documented. Tool calling similarly requires separate evaluation of selection, execution validation and final-answer fidelity.

Reference: https://docs.ollama.com/capabilities/tool-calling

## Actual verification (2026-12-02)

Type checking and build passed. All 47 unit tests passed, including the previous phases' tests. The local qwen3:4b evaluation passed all 13 scenarios: exact tool selection 100%, argument matching 100%, and fixed final-response checks 100%. It made 22 LLM calls, consuming 7674 input and 6076 output tokens, with no unknown usage. Average end-to-end scenario latency was 8158.11 ms, including initial model loading. Both multiple-call scenarios executed the expected two calls. Unsupported TSLA, missing symbols, trade execution and shell execution caused no tool execution. No assertions were relaxed.

Debugging discoveries: the old request serializer dropped assistant metadata, so preserving `tool_calls` and `thinking` during replay was essential. The existing content parser already accepted empty strings; native call-envelope validation was added without requiring nonempty prose. The thinking-only local model continues generating substantial reasoning despite `think: false`; token totals include that work. Unlike Phase 2's extraction benchmark, these scenarios passed, but different prompts and acceptance criteria mean this does not establish an improvement on the earlier benchmark. The TSLA response also asks for clarification despite already identifying the unsupported symbol, illustrating that passing the defined checks does not imply ideal wording.
