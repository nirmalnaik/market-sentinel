# Phase 5: MCP integration

## Responsibilities and lifecycle

The host is Market Sentinel: it owns the model conversation, safety budgets and allowlist. Its MCP client initializes a connection, discovers tools and sends protocol requests. The financial server exposes the existing deterministic mock handlers. Stdio carries JSON-RPC on the child's stdin/stdout; diagnostics belong on stderr. The server never writes application logs to stdout. The client drains child stderr without forwarding untrusted messages into logs or model history.

```mermaid
sequenceDiagram
    participant Host as Agent host
    participant Client as MCP provider
    participant Server as Financial stdio server
    participant Model as Ollama
    Host->>Client: connect
    Client->>Server: Spawn + initialize
    Server-->>Client: Capabilities
    Client->>Server: tools/list
    Server-->>Client: Definitions
    Client->>Client: Allowlist + schema validation
    Host->>Model: Trusted Ollama definitions + conversation
    Model-->>Host: Requested tool calls
    Host->>Client: execute(name, arguments, deadline signal)
    Client->>Client: Validate arguments
    Client->>Server: tools/call
    Server->>Server: Validate and run shared mock handler
    Server-->>Client: Compact structuredContent + text compatibility result
    Client->>Client: Validate result shape and requested symbol
    Client-->>Host: Outcome + execution latency
    Host->>Model: Append tool result; continue bounded loop
    Host->>Client: close in finally
    Client->>Server: Close pipes and terminate child
```

Native tool calling is the model-facing selection interface. MCP standardizes tool discovery and invocation outside the agent process. They are complementary: Ollama still selects native function calls, while MCP performs their execution. No financial logic moved into the client. The native registry remains usable through the same minimal `ToolProvider` interface, whose execute method can return synchronously or asynchronously. The old registry option is retained for compatibility. The host chooses the provider explicitly; there is no fallback when MCP fails.

## SDK and implementation decisions

Installed official `@modelcontextprotocol/sdk` **1.32.2**, locked through package-lock.json. The upstream repository now has split v2 packages, while v1 receives maintenance updates. This implementation deliberately uses the verified v1 `Client`, `McpServer.registerTool`, stdio transports, `listTools` and `callTool` APIs. The installed declarations confirm timeout and AbortSignal options; transport source confirms hidden Windows child windows and cleanup escalation. Existing Zod 4.6.7 is reused. No orchestration framework was added. A small declaration supplies `HeadersInit` from Node's `RequestInit['headers']` because the SDK references that global alias; library type checking remains enabled without adding browser globals or skipping checks.

`financial-server.ts` registers the existing three handlers with the exported shared strict Zod symbol schema. `main.ts` is the executable transport entry point. The client selects the adjacent .ts entry under tsx or .js entry in compiled builds, using process.execPath with no shell. SDK default environment inheritance is limited. The child is trusted local application code, not a path chosen by the model.

Discovery must return exactly the three expected unique names with equivalent schemas (ignoring only the JSON Schema dialect declaration). Unexpected names, pagination, missing tools, duplicates or incompatible arguments cause connection failure and cleanup. After validation, locally trusted descriptions and canonical schemas are mapped to Ollama definitions so remote descriptions cannot inject instructions. This is deliberately a fixed financial allowlist, not a plugin marketplace. Discovery happens once per session; capability changes require a fresh connection.

## Security and failures

Arguments are validated at both client and server. Unknown operations never run. Results require structuredContent, strict per-tool output schemas, `mock: true`, matching symbols and bounded strings. Arbitrary response text and error bodies are not placed in history. The server provides compact JSON text alongside structuredContent for MCP compatibility; only structuredContent enters the agent. External string fields are still untrusted data, never executed as instructions. Existing host grounding and context controls remain in force; schemas cannot establish factual truth or completely prevent prompt injection.

Initialization, discovery and tool requests use a 10-second provider timeout. Execution also receives the agent's overall AbortSignal. Timeout/transport failures close the connection and produce explicit outcomes, never local fallback data. Server tool errors and invalid result shapes are sanitized. Connection setup failure prevents the evaluation from running; setup and discovery are recorded separately from agent execution. The evaluation closes its provider in finally. SDK close may require a short process-termination grace interval beyond a request deadline; no additional financial work is started during cleanup.

Observability includes startup and discovery latency, connection failure count, disconnect status, per-tool round-trip execution latency/status, and existing per-iteration, cumulative token and end-to-end agent metrics. No private model reasoning is logged. The live test output contains only predefined test-case results. One MCP connection is reused across the 12 scenarios; setup overhead is not hidden in per-agent means and is reported separately.

## Alternatives and scaling

In-process execution is faster and simpler but couples host and tools. Stdio gives a process boundary and portable protocol without a network service, authentication stack or cloud dependency. Streamable HTTP is a future option for shared services and distributed deployment, requiring authentication, authorization, origin controls, rate limits and transport security. Current stdio isolation is not an operating-system sandbox. Production use would also require process pooling, output-size budgets, richer audit controls, retries only for safe operations, negotiated schemas and reconnection policy. A transient MCP outage currently ends tool execution rather than retrying or falling back.

## Verification and baseline provenance

The requested latest baseline is **12/12 passed, zero context stops, 8253 ms average latency**, recorded as previously reported, not independently rerun evidence. Earlier historical failures remain in the Phase 4/context documents. Native and MCP suites in this phase share the exact scenario definitions, expected facts and sequential-execution assertion; neither expected results nor safety limits were relaxed.

The portfolio architecture at `docs/portfolio/architecture.svg` was present when implementation resumed. Its SHA-256 before changes was `A8A9C031977ACB043CEEA9D062663139AA7D0E2797BE4E1913A54F2A1F42E7A3`; no edits to this file are part of Phase 5.

References: https://github.com/modelcontextprotocol/typescript-sdk/tree/v1.x and installed package declarations/source.

## Actual results (2026-12-03)

Typecheck and build passed. All **77 software tests** passed, retaining earlier regressions. Real stdio tests verify startup/initialization, discovery, all nine tool/symbol combinations against native results, shutdown, unexpected child exit, initialization timeout and failed-discovery cleanup. Mocked SDK failures verify sanitized server errors, malformed structured results and request-timeout behavior. Cancellation and async agent integration are covered. The compiled JS client/server path was independently smoke-tested and returned the expected AAPL mock price, then closed its child. The portfolio SVG's SHA-256 still matches the pre-change value.

| Metric | Previously reported baseline | Native rerun | MCP rerun |
| --- | ---: | ---: | ---: |
| Scenarios passed | 12/12 | 12/12 | 11/12 |
| Context stops | 0 | 0 | 0 |
| Mean agent latency | 8253 ms | 11397.60 ms | 8151.45 ms |
| Input tokens | Not supplied | 8087 | 7611 |
| Output tokens | Not supplied | 7817 | 5735 |
| Unknown usage | Not supplied | 0 | 0 |
| Executed tool calls | Not supplied | 10 | 9 |
| Total execution latency | Not supplied | 2.01 ms | 14.14 ms |
| Mean tool execution latency | Not supplied | 0.20 ms | 1.57 ms |

MCP startup took 491.93 ms, including 12.71 ms discovery. Connection failures were zero. These setup timings are separate from agent means. Native and MCP tool outputs were structurally equal in all nine deterministic parity checks; client validation normalizes property order, so serialized JSON need not be byte-identical.

MCP scenario 8 successfully executed NVDA price, then the model requested the identical call on iteration 2 rather than the company profile. The repeated-call guard terminated before executing the duplicate. The result is an explicit failed assertion (`repeated_call`), not a transport failure, and the suite exited nonzero. No rerun was selected to hide this failure. All other MCP scenarios passed, including multiple-price calls, unsupported symbols, clarification and unauthorized requests.

The MCP mean is lower in this run, but it is not evidence that MCP accelerates inference: generation varied, output token counts differed, one scenario stopped early, and native ran before MCP. Tool-level measurements show the expected additional round-trip overhead. Repeated paired runs would be needed for robust performance claims. The previously reported 8253 ms baseline remains separately labeled; it was not replaced with an invented measurement.

Debugging discoveries: the SDK needed a missing Node header type alias; discovery schemas matched after ignoring only `$schema`; the SDK itself handles Windows-hidden spawning and termination; and external results require explicit shape validation even when the protocol envelope is valid. Safety behavior and context engineering remained intact under asynchronous execution. The remaining live-model repeated-call failure is a model reliability limitation, not grounds to relax the guardrail.
