# Phase 4: bounded agentic loop

## Context investigation follow-up (2026-12-03)

The original context failures were false-positive stops from byte-as-token estimation and retained optional reasoning, not cumulative token accounting or duplicate tool schemas. The measured-prefix correction and complete debugging analysis are in `06-context-engineering.md`. All 67 unit tests, typecheck and build passed. The unchanged live evaluation passed 11/12 with zero context stops: scenario 7 completed in two requests and scenario 8 in three. Scenario 6 hit the unchanged output-generation cap and was rejected as `llm_error`. Actual totals: 8087 input tokens, 7381 output tokens, 11176.17 ms mean latency. Compared with the user's reported baseline (10/12, 7829 input, 5981 output, 8426 ms), completion improved but latency and usage increased. Historical results below remain preserved, not rewritten as current measurements.

## Purpose and lifecycle

The loop lets the local model choose additional read-only tools after seeing earlier results. It reuses the Ollama client and financial registry; the Phase 2 structured-output component and Phase 3 two-stage flow remain available unchanged. All financial fixtures remain explicitly MOCK.

```mermaid
sequenceDiagram
    participant Caller
    participant Agent
    participant Ollama
    participant Registry
    Caller->>Agent: Request
    loop Until complete or bounded stop
        Agent->>Agent: Check deadline, iterations, context + output reserve
        Agent->>Ollama: History + tool definitions + output limit
        Ollama-->>Agent: Assistant message and optional tool calls
        Agent->>Agent: Preserve history; check tool budget and duplicates
        alt Tool calls present
            Agent->>Registry: Sequential named calls
            Registry-->>Agent: Validated MOCK results or sanitized failures
            Agent->>Agent: Append tool results
        else No tool calls
            Agent->>Agent: Render evidence or return clarification/refusal
        end
    end
    Agent-->>Caller: Content, termination reason, metrics
```

`runAgent` owns in-memory conversation state for a single execution. Each model request sees the accumulated assistant content, tool calls and tool results. Following the context investigation, optional prior reasoning is omitted in this Qwen loop; the transport still supports it for other consumers. Private reasoning and conversation text are excluded from returned telemetry. Each execution receives a UUID. Iterations record latency, estimated and measured per-request context utilization, warning status, LLM metrics and execution results. Aggregate tokens become null if an attempt has unknown usage; time and termination remain available.

## Limits and context management

Environment settings: `AGENT_MAX_ITERATIONS=5`, `AGENT_MAX_TOOLS=10`, `AGENT_TIMEOUT_MS=120000`, `AGENT_CONTEXT_WARNING=0.8`, `AGENT_OUTPUT_RESERVE=1024`. Context size continues to use `LLM_CONTEXT_WINDOW=4096`. Invalid settings fail before execution. Each iteration is one model call, including the final-answer call. Rejected tool requests consume the tool budget as attempted executions. An oversized batch is rejected before executing any member.

An overall abort timer reaches native fetch, including body consumption, independently of the client timeout. Deadline checks also surround tool execution. Current handlers are synchronous constant-time fixtures; JavaScript cannot preempt a blocking synchronous handler. Future external tools need cooperative cancellation or worker isolation. Injected clients must honor the AbortSignal. No new calls or results are accepted once the deadline has expired.

Preflight budgeting now anchors unchanged request prefixes to Ollama's measured input tokens, conservatively budgets only appended messages, and retains the full output reserve. Cold starts or modified prefixes use the byte fallback. Optional prior Qwen reasoning is omitted; evidence and tool-call messages remain intact. `num_predict` bounds generation, and actual prompt tokens are checked after inference. Capacity exhaustion terminates without summarizing, dropping evidence or silently truncating history. See `06-context-engineering.md` for the original byte-counting failure, formula, measurement distinctions and limitations.

Calls are identified by name plus recursively canonicalized arguments, independent of argument-key ordering and transport indexes. A duplicate within a batch or earlier iteration stops the run before that batch executes. Failed identical calls are also blocked; recovery must use a changed request. Unknown names and invalid arguments are handled by the existing Zod registry, never by evaluating generated code.

## Grounding and failure behavior

When tools were attempted, final content is rendered deterministically from successful mock results and explicit failure records, rather than trusting model-written financial claims. Failures never supply inferred financial values. Corrected requests can succeed in later iterations, but the run retains `tool_failure` if any earlier call failed, so partial recovery is visible. A final no-call response without prior tools may be a clarification/refusal and remains model text; it is not independently fact-checked.

Termination reasons: `completed`, `tool_failure`, `iteration_limit`, `tool_limit`, `deadline`, `repeated_call`, `context_exhausted`, `llm_error`, `invalid_response`. Guardrail stops return empty final content with available evidence in tool traces. This avoids presenting an unfinished answer as complete. Output-cap truncation or malformed response can result in `llm_error`; the model may use its output allowance on reasoning before producing a valid answer.

## Alternatives and scaling

A fixed two-stage flow is cheaper but cannot act on intermediate discoveries. An unbounded agent loop risks unlimited latency and repeated work. Automatic history summarization could extend context but risks losing constraints or inventing evidence; stopping is the initial policy. Model-written synthesis is more readable than deterministic evidence rendering, but needs stronger factual verification before it can replace trusted results. The evaluator therefore tests grounded application output, not free-form model synthesis.

The implementation has no scheduler, persistence, MCP or financial API. Production scaling would need admission limits, per-user quotas, cancellable asynchronous tools, bounded result sizes, durable audit records with redaction, a tokenizer-aware context estimator and explicit authorization for sensitive capabilities. Registry allowlisting is an execution boundary; prompt instructions alone are not authorization. Current tools have no trading or shell capability.

## Previous learning outcomes and provenance

The earlier structured-output run reported 12/12 JSON parsing and schema validation successes, but only 10/12 correct symbol sets and 6/12 fully correct records. Calling that a 12/12 semantic pass would misstate the recorded evidence. The earlier tool-calling run reported 13/13 defined scenario checks passing, with 22 LLM calls, 7674 input tokens, 6076 output tokens and 8158.11 ms mean latency. These are historical reports, not independently rerun live suites in this phase. Their unit regressions are included in the current test run.

The local thinking-only Qwen variant still consumes reasoning tokens despite `think: false`. Schema validity is not semantic correctness. Native tool calls require retaining assistant metadata and validating every requested operation. These conclusions remain applicable to the bounded loop.

## Debugging discoveries in this phase

The first live pass scored 10/12 scenarios, but exposed an unsafe classification: a 1024-token generation ended with unmarked, unfinished reasoning and no tool calls, which was initially treated as completion. The client now rejects length-truncated generations and generations reaching the requested cap, preserving available token counts without exposing the body. A regression proves that private truncated content is absent from returned telemetry. This conservative check can reject an otherwise complete answer exactly at the cap. No assertions were relaxed. Context-growth and reported-server-count regressions also verify stops before additional inference or tool execution.

The initial pass's 10/12 is debugging history, not the final verified result. The conservative byte budget can stop even when Ollama's actual token count is lower; measured completion failures are reported rather than bypassing the budget.

## Final verification, 2026-12-03

Type checking and build passed; all 63 unit tests passed. The independently rerun Phase 4 live evaluation completed all 12 scenarios and passed 10/12 (83.3%). Ten runs terminated `completed`; the two failures terminated `context_exhausted` (the two-symbol comparison and explicitly sequential price/profile request). Total usage was 7729 input and 5256 output tokens, with no unknown usage. Mean scenario latency was 7456.41 ms. The evaluation exited nonzero as intended. Default limits were retained and no failed assertions were weakened.

Successful multi-step execution is established by deterministic mocked tests, not by this live sequential scenario, which did not complete within the conservative default context budget. Grounding checks in the live suite assess deterministic evidence rendering and clarification/refusal patterns, not the truthfulness of arbitrary LLM prose. Prior 12/12 format-valid and 13/13 tool-flow reports were not independently rerun as live suites here; their unit tests were rerun.
