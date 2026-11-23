// The pure part of the agent: given a state and an event, return the next
// state. No I/O, no clocks, no randomness. That is what makes a run
// replayable: folding the logged events through `transition` always rebuilds
// the same state.

import type {
  ActiveState,
  AgentEvent,
  AgentState,
  AgentStatus,
  EventOf,
  TerminalState,
} from './types.js'

export class IllegalTransitionError extends Error {
  readonly from: AgentStatus
  readonly eventType: AgentEvent['type']

  constructor(from: AgentStatus, eventType: AgentEvent['type']) {
    super(`illegal transition: '${eventType}' while '${from}'`)
    this.name = 'IllegalTransitionError'
    this.from = from
    this.eventType = eventType
  }
}

export function isTerminal(state: AgentState): state is TerminalState {
  return state.status === 'done' || state.status === 'failed'
}

// Copy only the shared fields, so state-specific ones (like `call`) never
// leak into a state where they do not belong.
function base(s: AgentState) {
  return { runId: s.runId, goal: s.goal, step: s.step, maxSteps: s.maxSteps, history: s.history }
}

export function initialState(event: EventOf<'run_started'>): AgentState {
  return {
    status: 'planning',
    runId: event.runId,
    goal: event.goal,
    step: 0,
    maxSteps: event.maxSteps,
    history: [
      { role: 'system', content: event.system },
      { role: 'user', content: event.goal },
    ],
  }
}

export function transition(state: AgentState, event: AgentEvent): AgentState {
  if (event.runId !== state.runId) {
    throw new Error(`event for run ${event.runId} applied to run ${state.runId}`)
  }
  if (isTerminal(state)) throw new IllegalTransitionError(state.status, event.type)

  // A run can fail from any active state.
  if (event.type === 'run_failed') {
    return { ...base(state), status: 'failed', reason: event.reason, detail: event.detail }
  }

  const next = activeTransition(state, event)
  if (!next) throw new IllegalTransitionError(state.status, event.type)
  return next
}

function activeTransition(state: ActiveState, event: AgentEvent): AgentState | undefined {
  switch (state.status) {
    case 'planning': {
      if (event.type !== 'model_responded') return undefined
      const step = state.step + 1
      const out = event.output
      if (out.kind === 'final') {
        return {
          ...base(state),
          step,
          status: 'done',
          answer: out.text,
          history: [...state.history, { role: 'assistant', content: out.text }],
        }
      }
      return {
        ...base(state),
        step,
        status: 'calling_tool',
        call: out.call,
        history: [
          ...state.history,
          // Same shape the model is asked to produce, so it sees its own
          // earlier calls in a format it recognises.
          {
            role: 'assistant',
            content: JSON.stringify({ action: 'tool_call', tool: out.call.tool, args: out.call.args }),
          },
        ],
      }
    }

    case 'calling_tool':
      if (event.type !== 'tool_call_sent' || event.callId !== state.call.callId) return undefined
      return { ...base(state), status: 'awaiting_result', call: state.call }

    case 'awaiting_result':
      if (event.type === 'tool_succeeded' && event.callId === state.call.callId) {
        return { ...base(state), status: 'observing', observation: { role: 'tool', content: event.result } }
      }
      if (event.type === 'tool_failed' && event.callId === state.call.callId) {
        // A failed tool does not fail the run. The model sees the error and
        // can try something else.
        return {
          ...base(state),
          status: 'observing',
          observation: { role: 'tool', content: `error: ${event.error}` },
        }
      }
      return undefined

    case 'observing':
      if (event.type !== 'observation_recorded') return undefined
      return { ...base(state), status: 'planning', history: [...state.history, state.observation] }

    default:
      return assertNever(state)
  }
}

function assertNever(value: never): never {
  throw new Error(`unhandled state: ${JSON.stringify(value)}`)
}

/** Rebuild a run's state from its event log. */
export function replay(events: readonly AgentEvent[]): AgentState {
  const [first, ...rest] = events
  if (!first || first.type !== 'run_started') {
    throw new Error('replay: the first event must be run_started')
  }
  return rest.reduce<AgentState>((state, event) => transition(state, event), initialState(first))
}
