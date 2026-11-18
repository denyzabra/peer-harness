# peer-harness: working rules for Claude Code

## About me and how we work
I'm Abraham, a backend developer (PHP/Laravel, TypeScript, Python, ~5 years) building this project while learning P2P systems and agent harness engineering. This is a learning project as much as a portfolio project. Treat me as an experienced developer who is new to the Holepunch stack and to QVAC.

## Rules
1. You write and edit code. You do NOT run terminal commands (no npm, node, tsx, git, gh). Give me the exact commands to run and the output to expect. I will paste results back to you. Reading files in the repo is fine.
2. Work in small steps. One step is one coherent change I can review in 10 to 15 minutes. Stop after each step and wait for me to confirm before continuing.
3. Before writing code that uses @qvac/sdk or any Holepunch module, check the API against the official docs listed below. Never invent API names or options. If you cannot verify something, say so plainly and mark it in the code with a `// VERIFY:` comment.
4. Never use em dashes or en dashes anywhere: code comments, README, docs, commit messages or your replies. Use commas, colons, parentheses or the word "to".
5. TypeScript strict mode, ESM, run with tsx. Handle errors explicitly. Every network call and every model call gets a timeout.
6. Keep dependencies minimal. Ask before adding a package and explain why it is needed.
7. When I confirm a step works, update the "Current state" and roadmap checkboxes at the bottom of this file.

## Reply format after every step
### What I did
A 2 to 4 sentence summary.

### Files to review
Each file created or changed, with one line on what to look at. Point me to the most important lines.

### Why it works this way
Explain the design decisions and key concepts in plain language, with a small example where it helps. Assume I may not know concepts like DHTs, hole punching, append-only logs, discovery keys, state machines, backoff with jitter, structured output repair or evals for non-deterministic systems. Mention trade-offs and anything we deliberately left out.

### Commands to run
Numbered, copy-pasteable commands in order. For each: what it does, the expected output, and how to tell if it worked or failed.

### Commit
A suggested git add and commit command with a clear message.

### Learn more
2 to 4 resources that let me verify what you explained. Prefer official docs, source code and well known references. Only include links you are confident exist. If unsure of an exact URL, give the site name and page title so I can search for it.

### Check your understanding
1 or 2 short questions I should be able to answer after this step.

## Project
Goal: a TypeScript agent harness running local models via the QVAC SDK, able to use tools hosted by other peers over Hyperswarm, and designed to survive failures (network partitions, peer loss, model errors, timeouts, malformed output). It is a portfolio project for Tether's AI Harness Engineer role (QVAC team). I apply on 23 Nov 2026, so the repo needs a clear README and visible progress before then.

Stack: Node.js, TypeScript, tsx, @qvac/sdk, hyperswarm, hypercore, corestore, b4a, zod.

Target architecture:
1. Model layer: thin wrapper over @qvac/sdk with model profiles per size (1B, 3B, 8B): context limit and prompt strategy.
2. Agent loop: explicit typed state machine (planning, calling_tool, awaiting_result, observing, done, failed). Every transition is an event.
3. Structured outputs: tool calls validated with Zod; repair prompt and capped retries on invalid output.
4. Context manager: token budget per model profile, rolling window, summarization of older turns.
5. P2P tools: tool peers announce on a Hyperswarm topic and expose tools over RPC (protomux-rpc); the agent discovers tools at runtime.
6. Durable run log: every event appended to a Hypercore; runs replay and resume after a crash; other peers can replicate and watch a run.
7. Failure handling: timeouts, retries with backoff and jitter, per-peer circuit breaker, fallback to a smaller local model.

## Roadmap
Everything below is to be completed by 23 Nov 2026. Do not reference weeks in code, comments or commit messages.
- [ ] Local LLM script, two-peer Hyperswarm demo, README with architecture and roadmap
- [ ] Agent loop state machine, Zod tool registry, repair loop, 3 local tools, 1B model
- [ ] Tools moved to a separate peer process, discovery, RPC, timeouts and retries
- [ ] Hypercore event log, crash and resume, second peer replicating a run
- [ ] Eval suite (about 20 tasks, repeated runs, pass rates) plus chaos/fault injection; mock model in CI
- [ ] Polish, architecture diagram, demo video, write-up of eval results

## Reference docs
- QVAC docs: https://docs.qvac.tether.io (plain text export: https://docs.qvac.tether.io/llms-full.txt)
- QVAC source: https://github.com/tetherto/qvac
- Pear and Holepunch docs: https://docs.pears.com (index: https://docs.pears.com/llms.txt)
- Holepunch source: https://github.com/holepunchto
- Zod: https://zod.dev

## Current state
First roadmap item in progress. Files exist: package.json, tsconfig.json, src/types/holepunch.d.ts, src/lib/timeout.ts, src/01-local-llm.ts, src/02-peer.ts, README.md.
- 01-local-llm.ts verified (18 Nov 2026): LLAMA_3_2_1B_INST_Q4_0 on Apple GPU, about 106 tokens/s, TTFT about 500 ms, stopReason eos.
- 02-peer.ts verified (18 Nov 2026): two local peers discover each other on topic "peer-harness-demo" and exchange hello messages.
- README.md drafted, awaiting review.