// The impure part of the agent: it looks at the current state, performs the
// one side effect that state calls for (call the model, call a tool), turns
// the outcome into an event and feeds it to the pure `transition`.

import { randomUUID } from 'node:crypto'
import { TimeoutError, withTimeout } from '../lib/timeout.js'
import { initialState, isTerminal, transition } from './machine.js'
import type { AgentEvent, AgentState, EventBody, EventMeta, Message, ModelOutput, ToolCall } from './types.js'

export interface AgentModel {
  next(history: readonly Message[]): Promise<ModelOutput>
}

/** A tool takes untrusted arguments from the model and returns text for it to read. */
export type ToolFn = (args: unknown) => Promise<string>

export interface RunOptions {
  goal: string
  system: string
  model: AgentModel
  tools: Readonly<Record<string, ToolFn>>
  maxSteps?: number
  modelTimeoutMs?: number
  toolTimeoutMs?: number
  /** Called after every event is applied. The run log will plug in here. */
  onEvent?: (event: AgentEvent, state: AgentState) => void
}

export interface RunResult {
  state: AgentState
  events: AgentEvent[]
}

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export async function runAgent(opts: RunOptions): Promise<RunResult> {
  const { goal, system, model, tools, onEvent } = opts
  const maxSteps = opts.maxSteps ?? 8
  const modelTimeoutMs = opts.modelTimeoutMs ?? 60_000
  const toolTimeoutMs = opts.toolTimeoutMs ?? 10_000

  const runId = randomUUID()
  const events: AgentEvent[] = []

  const stamp = <B extends EventBody>(body: B): B & EventMeta => ({
    ...body,
    runId,
    seq: events.length,
    at: Date.now(),
  })

  const record = (event: AgentEvent, next: AgentState): AgentState => {
    events.push(event)
    try {
      onEvent?.(event, next)
    } catch (err) {
      console.error('[agent] onEvent listener threw:', err)
    }
    return next
  }

  const started = stamp({ type: 'run_started' as const, goal, system, maxSteps })
  let state = record(started, initialState(started))

  const emit = (body: EventBody): void => {
    const event = stamp(body)
    state = record(event, transition(state, event))
  }

  async function decide(history: readonly Message[]): Promise<EventBody> {
    try {
      // Outer backstop only: it does not cancel anything. Model adapters own
      // cancellation of their own requests (see QvacModel.complete), so this
      // should be set higher than the adapter's total retry budget.
      const out = await withTimeout(model.next(history), modelTimeoutMs, 'model.next')
      if (out.kind === 'final') return { type: 'model_responded', output: out }
      const call: ToolCall = { callId: randomUUID(), tool: out.tool, args: out.args }
      return { type: 'model_responded', output: { kind: 'tool_call', call } }
    } catch (err) {
      const reason = err instanceof TimeoutError ? 'model_timeout' : 'model_error'
      return { type: 'run_failed', reason, detail: errorMessage(err) }
    }
  }

  async function invoke(call: ToolCall): Promise<EventBody> {
    // hasOwn, not tools[name]: a model asking for "toString" must not reach
    // Object.prototype.toString.
    if (!Object.hasOwn(tools, call.tool)) {
      const available = Object.keys(tools).join(', ')
      return { type: 'tool_failed', callId: call.callId, error: `unknown tool '${call.tool}'. Available: ${available}` }
    }
    const fn = tools[call.tool]!
    try {
      const result = await withTimeout(fn(call.args), toolTimeoutMs, `tool ${call.tool}`)
      return { type: 'tool_succeeded', callId: call.callId, result }
    } catch (err) {
      return { type: 'tool_failed', callId: call.callId, error: errorMessage(err) }
    }
  }

  while (!isTerminal(state)) {
    const current = state
    switch (current.status) {
      case 'planning':
        if (current.step >= current.maxSteps) {
          emit({ type: 'run_failed', reason: 'max_steps', detail: `no final answer after ${current.maxSteps} model calls` })
        } else {
          emit(await decide(current.history))
        }
        break

      case 'calling_tool':
        // Logged before the tool runs. After a crash, a run found in
        // awaiting_result means the tool may already have executed.
        emit({ type: 'tool_call_sent', callId: current.call.callId })
        break

      case 'awaiting_result':
        emit(await invoke(current.call))
        break

      case 'observing':
        emit({ type: 'observation_recorded' })
        break
    }
  }

  return { state, events }
}
