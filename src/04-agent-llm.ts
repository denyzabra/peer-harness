// Run the agent with the real local 1B model and the three local tools on a
// few small tasks. Prints every event, every repair, and a check of each run.
// This is a preview of the eval suite, not the suite itself.

import { close } from '@qvac/sdk'
import { runAgent } from './agent/loop.js'
import type { AgentEvent } from './agent/types.js'
import { withTimeout } from './lib/timeout.js'
import { PROFILE_1B, QvacModel, type ChatMessage } from './model/qvac-model.js'
import { localTools } from './tools/local.js'
import { ToolRegistry } from './tools/registry.js'

interface Task {
  goal: string
  /** The run only passes if this tool was called successfully. */
  tool: string
  check: (answer: string) => boolean
}

const year = String(new Date().getFullYear())

// Checks are strict on purpose. A model that guesses instead of calling the
// tool must fail, even when its guess looks plausible.
const tasks: Task[] = [
  { goal: 'What is 17 multiplied by 23?', tool: 'calculator', check: (a) => a.includes('391') },
  {
    goal: 'What is the current date and time in the Asia/Tokyo time zone?',
    tool: 'current_time',
    check: (a) => a.includes(year),
  },
  {
    goal: 'How many words are in this text: "peer to peer networks do not need a central server"?',
    tool: 'text_stats',
    check: (a) => /\b10\b|\bten\b/i.test(a),
  },
]

const SYSTEM = [
  'You are a careful assistant that answers by using tools.',
  'Never calculate, count or state the time from memory: always call the matching tool first,',
  'then give the final answer based on the tool result.',
].join(' ')

// Two worked examples, using different values from the real tasks so the
// model learns the pattern rather than copying an answer.
const call = (tool: string, args: object): string => JSON.stringify({ action: 'tool_call', tool, args })
const final = (answer: string): string => JSON.stringify({ action: 'final', answer })
const EXAMPLES: ChatMessage[] = [
  { role: 'user', content: 'What is 120 divided by 8?' },
  { role: 'assistant', content: call('calculator', { op: 'divide', a: 120, b: 8 }) },
  { role: 'user', content: 'Tool result:\n15' },
  { role: 'assistant', content: final('120 divided by 8 is 15.') },
  { role: 'user', content: 'How many words are in this text: "local models run offline"?' },
  { role: 'assistant', content: call('text_stats', { text: 'local models run offline' }) },
  { role: 'user', content: 'Tool result:\n{"characters":24,"words":4,"lines":1}' },
  { role: 'assistant', content: final('The text has 4 words.') },
]

function toolsCalled(events: readonly AgentEvent[]): Set<string> {
  const byCallId = new Map<string, string>()
  const ok = new Set<string>()
  for (const e of events) {
    if (e.type === 'model_responded' && e.output.kind === 'tool_call') byCallId.set(e.output.call.callId, e.output.call.tool)
    if (e.type === 'tool_succeeded') {
      const tool = byCallId.get(e.callId)
      if (tool) ok.add(tool)
    }
  }
  return ok
}

const registry = new ToolRegistry(localTools)
let model: QvacModel | undefined
let passed = 0

try {
  console.log(`[agent] loading ${PROFILE_1B.label}...`)
  model = await QvacModel.load(PROFILE_1B, registry.specs(), {
    examples: EXAMPLES,
    onProgress: (pct) => process.stdout.write(`\r[agent] download ${pct.toFixed(1)}%   `),
    onRepair: ({ attempt, error }) => console.log(`     repair #${attempt}: ${error.replaceAll('\n', ' ')}`),
  })
  console.log('\n[agent] model loaded')

  for (const task of tasks) {
    console.log(`\n=== ${task.goal}`)
    const started = Date.now()
    const { state, events } = await runAgent({
      goal: task.goal,
      system: SYSTEM,
      model,
      tools: registry.toolFns(),
      maxSteps: 6,
      // Above the adapter's own budget: 3 attempts x 30 s.
      modelTimeoutMs: 100_000,
      toolTimeoutMs: 5_000,
      onEvent: (e) => {
        if (e.type === 'model_responded' && e.output.kind === 'tool_call') {
          console.log(`  -> ${e.output.call.tool} ${JSON.stringify(e.output.call.args)}`)
        } else if (e.type === 'tool_succeeded') {
          console.log(`  <- ${e.result}`)
        } else if (e.type === 'tool_failed') {
          console.log(`  <- error: ${e.error.replaceAll('\n', ' ')}`)
        } else if (e.type === 'run_failed') {
          console.log(`  !! ${e.reason}: ${e.detail}`)
        }
      },
    })

    const ms = Date.now() - started
    const stats = `${state.step} model calls, ${events.length} events, ${ms} ms`
    if (state.status !== 'done') {
      console.log(`  FAIL: run ended in '${state.status}' (${stats})`)
      continue
    }
    const usedTool = toolsCalled(events).has(task.tool)
    const correct = task.check(state.answer)
    console.log(`  answer: ${state.answer}`)
    if (usedTool && correct) {
      passed++
      console.log(`  PASS (${stats})`)
    } else {
      const why = [!usedTool && `did not call ${task.tool}`, !correct && 'answer failed the check'].filter(Boolean)
      console.log(`  FAIL: ${why.join(', ')} (${stats})`)
    }
  }

  console.log(`\n${passed}/${tasks.length} tasks passed`)
} catch (err) {
  console.error('[agent] failed:', err)
  process.exitCode = 1
} finally {
  if (model) await model.dispose().catch((err: unknown) => console.error('[agent] unload failed:', err))
  await withTimeout(close(), 15_000, 'close').catch((err: unknown) => console.error('[agent] close failed:', err))
}
