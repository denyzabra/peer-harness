# peer-harness

A TypeScript agent harness that runs local language models with the [QVAC SDK](https://docs.qvac.tether.io) and calls tools hosted by other peers over [Hyperswarm](https://docs.pears.com/p2p/reference/building-blocks/hyperswarm.md). It is built to keep working when things break: network partitions, peers disappearing, model errors, timeouts and malformed model output.

No cloud APIs and no central server. The model runs on your machine, the tools run on other machines, and they find each other by topic on a DHT.

## Status

Early. Two standalone demos work today; the harness itself is being built in the order shown in the [roadmap](#roadmap).

| Demo | What it shows | Measured (MacBook Pro, Apple GPU) |
| --- | --- | --- |
| `npm run llm` | Load Llama 3.2 1B Instruct (Q4_0) locally and stream a completion | about 106 tokens/s, about 500 ms to first token |
| `npm run peer` | Two processes find each other on a Hyperswarm topic and exchange messages over an encrypted connection | connects in a few seconds on the same machine |

## Architecture

```mermaid
flowchart LR
  subgraph Agent peer
    Loop[Agent loop<br/>typed state machine]
    Model[Model layer<br/>QVAC SDK, profiles 1B / 3B / 8B]
    Ctx[Context manager<br/>token budget, summarization]
    Val[Structured output<br/>Zod validation + repair]
    Log[(Run log<br/>Hypercore)]
    Fail[Failure handling<br/>timeouts, backoff, circuit breaker]
    Loop --> Model
    Loop --> Ctx
    Model --> Val --> Loop
    Loop --> Log
    Loop --> Fail
  end

  subgraph Tool peers
    T1[Tool peer A]
    T2[Tool peer B]
  end

  Watcher[Observer peer<br/>replicates and watches runs]

  Fail <-->|RPC over Hyperswarm| T1
  Fail <-->|RPC over Hyperswarm| T2
  Log -.->|replication| Watcher
```

| Layer | Responsibility |
| --- | --- |
| Model layer | Thin wrapper over `@qvac/sdk`. A profile per model size sets the context limit and prompt strategy. |
| Agent loop | Explicit state machine: `planning`, `calling_tool`, `awaiting_result`, `observing`, `done`, `failed`. Every transition is an event. |
| Structured outputs | Tool calls are validated with Zod. Invalid output gets a repair prompt, with a capped number of retries. |
| Context manager | Token budget per model profile, rolling window, summarization of older turns. |
| P2P tools | Tool peers announce on a Hyperswarm topic and expose tools over RPC. The agent discovers tools at runtime. |
| Durable run log | Every event is appended to a Hypercore. Runs replay and resume after a crash; other peers can replicate a run and watch it live. |
| Failure handling | Timeouts on every model and network call, retries with backoff and jitter, a circuit breaker per peer, fallback to a smaller local model. |

## Quick start

Requirements: Node.js 22.17 or newer, npm 10.9 or newer. macOS, Linux or Windows supported by the QVAC SDK.

```sh
npm install
npm run typecheck
```

Run the local model demo. The first run downloads the model (several hundred MB) into the QVAC cache.

```sh
npm run llm
npm run llm -- "Your own prompt here"
```

Run the peer demo in two terminals. Both join the same topic and connect; type a line in one and it appears in the other.

```sh
npm run peer                 # terminal A
npm run peer                 # terminal B
npm run peer -- my-topic     # optional: pick your own topic name
```

## Design principles

- **Every model and network call has a timeout**, and a timeout cancels the underlying work rather than just abandoning the promise.
- **State is explicit.** The agent is a state machine with typed events, so a run can be logged, replayed and resumed.
- **Model output is untrusted input.** It is validated before anything acts on it.
- **Peers fail.** Tool calls assume the remote side can vanish mid-request.
- **Minimal dependencies.** Node, TypeScript, the QVAC SDK, Holepunch modules and Zod.

## Roadmap

- [ ] Local LLM script, two-peer Hyperswarm demo, README with architecture and roadmap
- [ ] Agent loop state machine, Zod tool registry, repair loop, 3 local tools, 1B model
- [ ] Tools moved to a separate peer process, discovery, RPC, timeouts and retries
- [ ] Hypercore event log, crash and resume, second peer replicating a run
- [ ] Eval suite (about 20 tasks, repeated runs, pass rates) plus chaos and fault injection; mock model in CI
- [ ] Polish, architecture diagram, demo video, write-up of eval results

## Project layout

```
src/
  01-local-llm.ts       local model demo
  02-peer.ts            two-peer Hyperswarm demo
  lib/timeout.ts        withTimeout helper used by every model and network call
  types/holepunch.d.ts  type declarations for Holepunch modules without bundled types
```

## Stack

Node.js, TypeScript (strict, ESM, run with tsx), [@qvac/sdk](https://github.com/tetherto/qvac), [hyperswarm](https://github.com/holepunchto/hyperswarm), [hypercore](https://github.com/holepunchto/hypercore), [corestore](https://github.com/holepunchto/corestore), [b4a](https://github.com/holepunchto/b4a), [zod](https://zod.dev).
# peer-harness
