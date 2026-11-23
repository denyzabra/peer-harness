// Drive the agent state machine with a scripted model (no LLM yet) through
// the happy path, several kinds of failure, and the step limit.
// After each run, replay the event log and check it rebuilds the same state.

import { deepStrictEqual } from 'node:assert/strict'
import { runAgent, type AgentModel, type ToolFn } from './agent/loop.js'
import { replay } from './agent/machine.js'
import type { AgentState, AgentStatus, ModelOutput } from './agent/types.js'
import { localTools } from './tools/local.js'
import { ToolRegistry } from './tools/registry.js'

/** Plays back a fixed list of outputs, one per model call. */
function scriptedModel(outputs: ModelOutput[]): AgentModel {
  let i = 0
  return {
    async next() {
      const out = outputs[i++]
      if (!out) throw new Error('script exhausted')
      return out
    },
  }
}

const hangingModel: AgentModel = { next: () => new Promise<ModelOutput>(() => {}) }

const registry = new ToolRegistry(localTools)
// A test-only tool that never returns, to exercise the tool timeout.
const hang: ToolFn = () => new Promise<string>(() => {})

const callAdd: ModelOutput = { kind: 'tool_call', tool: 'calculator', args: { op: 'add', a: 2, b: 3 } }
const answer: ModelOutput = { kind: 'final', text: 'The answer is 5.' }

interface Scenario {
  name: string
  expect: AgentStatus
  model: AgentModel
  maxSteps?: number
}

const scenarios: Scenario[] = [
  { name: 'happy path: tool call, then answer', expect: 'done', model: scriptedModel([callAdd, answer]) },
  {
    name: 'unknown tool: error is shown to the model, which recovers',
    expect: 'done',
    model: scriptedModel([{ kind: 'tool_call', tool: 'multiply', args: {} }, callAdd, answer]),
  },
  {
    name: 'invalid arguments: Zod rejects them, model retries with valid ones',
    expect: 'done',
    model: scriptedModel([
      { kind: 'tool_call', tool: 'calculator', args: { op: 'plus', a: '2', b: 3 } },
      callAdd,
      answer,
    ]),
  },
  {
    name: 'tool error: division by zero is shown to the model',
    expect: 'done',
    model: scriptedModel([
      { kind: 'tool_call', tool: 'calculator', args: { op: 'divide', a: 1, b: 0 } },
      callAdd,
      answer,
    ]),
  },
  {
    name: 'tool timeout: recorded as a failed call, model recovers',
    expect: 'done',
    model: scriptedModel([{ kind: 'tool_call', tool: 'hang', args: {} }, answer]),
  },
  {
    name: 'step limit: model never gives a final answer',
    expect: 'failed',
    maxSteps: 3,
    model: scriptedModel(Array.from({ length: 10 }, () => callAdd)),
  },
  { name: 'model timeout: model never responds', expect: 'failed', model: hangingModel },
]

function describe(state: AgentState): string {
  if (state.status === 'done') return `done, answer "${state.answer}"`
  if (state.status === 'failed') return `failed, ${state.reason} (${state.detail})`
  return state.status
}

let failures = 0
for (const s of scenarios) {
  console.log(`\n=== ${s.name}`)
  const { state, events } = await runAgent({
    goal: 'What is 2 + 3?',
    system: 'You can call tools. Reply with a final answer when done.',
    model: s.model,
    tools: { ...registry.toolFns(), hang },
    maxSteps: s.maxSteps ?? 8,
    modelTimeoutMs: 200,
    toolTimeoutMs: 200,
    onEvent: (e, st) => {
      console.log(`  #${e.seq} ${e.type.padEnd(21)} -> ${st.status}`)
      if (e.type === 'tool_failed') console.log(`       ${e.error.replaceAll('\n', '\n       ')}`)
    },
  })

  let ok = state.status === s.expect
  try {
    deepStrictEqual(replay(events), state)
  } catch {
    ok = false
    console.log('  replay produced a different state')
  }
  console.log(`  result: ${describe(state)}  ${ok ? 'PASS' : `FAIL (expected ${s.expect})`}`)
  if (!ok) failures++
}

console.log(`\n${scenarios.length - failures}/${scenarios.length} scenarios passed`)
process.exitCode = failures ? 1 : 0
