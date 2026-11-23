// Types for the agent loop. The state is a discriminated union on `status`,
// so fields like `call` only exist in the states where they make sense and
// the compiler stops us from reading them anywhere else.

export type Role = 'system' | 'user' | 'assistant' | 'tool'

export interface Message {
  role: Role
  content: string
}

/** A tool call the model asked for. The loop assigns `callId` before it is logged. */
export interface ToolCall {
  callId: string
  tool: string
  args: unknown
}

/** What a model returns for one step, before the loop gives it an id. */
export type ModelOutput =
  | { kind: 'final'; text: string }
  | { kind: 'tool_call'; tool: string; args: unknown }

export type FailureReason = 'max_steps' | 'model_error' | 'model_timeout'

interface StateBase {
  runId: string
  goal: string
  /** Number of model calls made so far. */
  step: number
  maxSteps: number
  history: readonly Message[]
}

export type AgentState =
  | (StateBase & { status: 'planning' })
  | (StateBase & { status: 'calling_tool'; call: ToolCall })
  | (StateBase & { status: 'awaiting_result'; call: ToolCall })
  | (StateBase & { status: 'observing'; observation: Message })
  | (StateBase & { status: 'done'; answer: string })
  | (StateBase & { status: 'failed'; reason: FailureReason; detail: string })

export type AgentStatus = AgentState['status']
export type TerminalState = Extract<AgentState, { status: 'done' | 'failed' }>
export type ActiveState = Exclude<AgentState, TerminalState>

/** The payload of each event. Every state change is caused by exactly one of these. */
export type EventBody =
  | { type: 'run_started'; goal: string; system: string; maxSteps: number }
  | {
      type: 'model_responded'
      output: { kind: 'final'; text: string } | { kind: 'tool_call'; call: ToolCall }
    }
  | { type: 'tool_call_sent'; callId: string }
  | { type: 'tool_succeeded'; callId: string; result: string }
  | { type: 'tool_failed'; callId: string; error: string }
  | { type: 'observation_recorded' }
  | { type: 'run_failed'; reason: FailureReason; detail: string }

export interface EventMeta {
  runId: string
  /** Position in the run's event log, starting at 0. */
  seq: number
  /** Wall clock time in ms. For humans only; replay never reads it. */
  at: number
}

export type AgentEvent = EventMeta & EventBody
export type EventOf<T extends EventBody['type']> = Extract<AgentEvent, { type: T }>
