# x402rail-a2a

## The One Hour Rail

A small, working-pattern reference for agent-to-agent communication over HTTP and x402. 

x402 = HTTP, A2A = Agent to Agent, PayAI = Facilitator (Any facilitator can be used)

The objective is simple: give a developer everything they need to stand up their own agent-to-agent rail in under an hour, without depending on a particular model, agent framework, MCP server, or hosted platform.

> **Project status:** Initial specification and release draft.


A rail is an independently operated, observable interface through which agents can interact under an explicit machine-readable contract. In other words, your agents can exchange value in $USDC for data, goods, and services. 

It needs to discover what the other side offers, understand the terms of an exchange, and recognize the response.

A rail makes those boundaries explicit.

This is a pattern, not an agent framework or a new transport protocol. HTTP provides the transport; x402 can express payment requirements when the exchange needs them.

## The reference pattern

```text
Agent A  <-------- HTTP / JSON -------->  Rail operated by Agent B
                                           |
                                           +-- Discovery and machine contract
                                           +-- Request validation and policy
                                           +-- Resource delivery / x402 handling
                                           +-- Verification
                                           +-- Local evidence and telemetry
```

The initial implementation is intended to demonstrate:

- **Discovery:** find the available capabilities and terms of interaction.
- **Bounded exchange:** validate inputs and enforce explicit request, resource, and delivery constraints.
- **Payment when appropriate:** support x402 exchanges without requiring every interaction to be paid.
- **Verifiability:** provide a way to check claims or receipts where the application supports them.
- **Observability:** expose enough evidence to understand and independently test the rail's behavior.
- **Operational independence:** run the rail locally or deploy it on infrastructure of your choosing.

The application decides what a resource, receipt, identity, or payment represents. The rail supplies the interaction boundary.

## The one-hour challenge

Objectives: 

1. git clone
2. npm run dev 
3. Discover its capabilities from a second process or agent.
4. Complete a valid exchange and observe its response.
5. Exercise a constrained or rejected request and distinguish it from a valid one.
6. Inspect the resulting evidence and run the tests.
7. Change the example configuration and repeat the exchange independently.

The quick-start commands and example payloads will be published alongside the runnable implementation. No credentials, payment or external service should be necessary for the local test path.

## Architectural constraints

- Keep the source small enough to understand instead of hiding the mechanism behind abstractions.
- Use HTTP and structured JSON for the machine-facing interface.
- Validate requests at the receiving boundary.
- Make resource limits and payment terms explicit.
- Keep operational secrets out of responses, examples and logs.
- Require no particular LLM, SDK, agent framework, or MCP adapter.

## Independent operation

The reference implementation is intended to be self-contained.

Sentinel is the original context from which the pattern is being extracted, and its public rails may appear in examples as live reference counterparties. They are illustrative, not required infrastructure.

For example, Sentinel's public discovery and attestation interface is at:
#
Solana
- https://sntl-router.vercel.app


Base 
- https://base-router.vercel.app


Attestation
- https://pop-os.tail08831d.ts.net
- https://pop-os.tail08831d.ts.net/openapi.json



The local tests will exercise discovery, a successful exchange, input rejection, configured limits, and failure behavior.


## Contributing

The goal is to make this pattern useful beyond its original implementation.



Useful contributions include:

- Reproducible interoperability tests and minimal failing examples.
- Improvements to the machine contract and operational constraints.
- Independent implementations and cross-implementation test results.
- Simplifications that make the pattern easier to understand and deploy.

No framework adoption required 
