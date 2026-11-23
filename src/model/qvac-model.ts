// Adapter from the agent loop to a local QVAC model. It turns the agent's
// history into a chat prompt, asks the model for one JSON action under a
// JSON Schema grammar, validates it with Zod, and on invalid output sends a
// repair prompt, up to a capped number of retries.
// API checked against @qvac/sdk 0.24.0 types and its bundled example
// dist/examples/llamacpp-structured-output.js

import { cancel, completion, loadModel, unloadModel, LLAMA_3_2_1B_INST_Q4_0 } from '@qvac/sdk'
import { z } from 'zod'
import type { AgentModel } from '../agent/loop.js'
import type { Message, ModelOutput } from '../agent/types.js'
import { withTimeout } from '../lib/timeout.js'
import type { ToolSpec } from '../tools/registry.js'

/** Per-model settings. Larger models get their own profile later. */
export const PROFILE_1B = {
  label: 'Llama 3.2 1B Instruct Q4_0',
  modelSrc: LLAMA_3_2_1B_INST_Q4_0,
  ctxSize: 4096,
  /** Max tokens per reply. A JSON action is short; this also caps runaway output. */
  maxTokens: 256,
  attemptTimeoutMs: 30_000,
  /** Repair retries after the first attempt, so up to 3 completions per step. */
  maxRepairs: 2,
  loadTimeoutMs: 10 * 60_000,
}
export type ModelProfile = typeof PROFILE_1B

// What the model must reply with. The JSON Schema grammar (below) keeps the
// output syntactically valid; this Zod schema checks the meaning, for
// example that a tool_call actually names a tool.
const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('tool_call'),
    tool: z.string(),
    args: z.record(z.string(), z.unknown()).default({}),
  }),
  z.object({ action: z.literal('final'), answer: z.string().min(1) }),
])

export type ParseResult = { ok: true; output: ModelOutput } | { ok: false; error: string }

export function parseAction(raw: string): ParseResult {
  let json: unknown
  try {
    json = JSON.parse(raw.trim())
  } catch (err) {
    return { ok: false, error: `not valid JSON (${err instanceof Error ? err.message : String(err)})` }
  }
  const parsed = actionSchema.safeParse(json)
  if (!parsed.success) return { ok: false, error: z.prettifyError(parsed.error) }
  const a = parsed.data
  return a.action === 'final'
    ? { ok: true, output: { kind: 'final', text: a.answer } }
    : { ok: true, output: { kind: 'tool_call', tool: a.tool, args: a.args } }
}

export class ModelOutputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ModelOutputError'
  }
}

export interface RepairInfo {
  attempt: number
  error: string
  raw: string
}

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

export interface QvacModelOptions {
  onProgress?: (percentage: number) => void
  onRepair?: (info: RepairInfo) => void
  /**
   * Example exchanges placed between the system prompt and the real
   * conversation (few-shot prompting). Small models copy the pattern they
   * are shown far more reliably than they follow written rules.
   */
  examples?: readonly ChatMessage[]
}

function toolPrompt(tools: readonly ToolSpec[]): string {
  const lines = tools.map((t) => `- ${t.name}: ${t.description} Arguments schema: ${JSON.stringify(t.parameters)}`)
  return [
    'You can use these tools:',
    ...lines,
    '',
    'Reply with exactly one JSON object and nothing else.',
    'To call a tool: {"action":"tool_call","tool":"<tool name>","args":{...}}',
    'To give the final answer: {"action":"final","answer":"<short answer>"}',
    'Call one tool at a time. After a tool result, either call another tool or give the final answer.',
  ].join('\n')
}

export class QvacModel implements AgentModel {
  private readonly modelId: string
  private readonly profile: ModelProfile
  private readonly prompt: string
  private readonly responseSchema: Record<string, unknown>
  private readonly onRepair: ((info: RepairInfo) => void) | undefined
  private readonly examples: readonly ChatMessage[]

  private constructor(modelId: string, profile: ModelProfile, tools: readonly ToolSpec[], opts: QvacModelOptions) {
    this.modelId = modelId
    this.profile = profile
    this.prompt = toolPrompt(tools)
    this.onRepair = opts.onRepair
    this.examples = opts.examples ?? []
    // Flat schema on purpose: simple grammars are the most reliable on small
    // models. The tool enum means the model can only name a real tool.
    // Per-tool argument checking happens in the tool registry.
    this.responseSchema = {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['tool_call', 'final'] },
        tool: { type: 'string', enum: tools.map((t) => t.name) },
        args: { type: 'object' },
        answer: { type: 'string' },
      },
      required: ['action'],
      additionalProperties: false,
    }
  }

  static async load(profile: ModelProfile, tools: readonly ToolSpec[], opts: QvacModelOptions = {}): Promise<QvacModel> {
    if (tools.length === 0) throw new Error('QvacModel needs at least one tool')
    const loading = loadModel({
      modelSrc: profile.modelSrc,
      modelConfig: { ctx_size: profile.ctxSize },
      onProgress: (p) => opts.onProgress?.(p.percentage),
    })
    const modelId = await withTimeout(loading, profile.loadTimeoutMs, 'loadModel', () =>
      cancel({ requestId: loading.requestId }),
    )
    return new QvacModel(modelId, profile, tools, opts)
  }

  async next(history: readonly Message[]): Promise<ModelOutput> {
    const messages = this.render(history)
    for (let attempt = 0; ; attempt++) {
      const raw = await this.complete(messages)
      const result = parseAction(raw)
      if (result.ok) return result.output
      if (attempt >= this.profile.maxRepairs) {
        throw new ModelOutputError(`invalid output after ${attempt + 1} attempts: ${result.error}`)
      }
      this.onRepair?.({ attempt: attempt + 1, error: result.error, raw })
      // The repair exchange lives only in this local copy, so the agent's
      // history (and the event log) stays clean.
      messages.push(
        { role: 'assistant', content: raw },
        {
          role: 'user',
          content: `That reply was invalid:\n${result.error}\nReply again with exactly one JSON object in the required format.`,
        },
      )
    }
  }

  async dispose(): Promise<void> {
    await withTimeout(unloadModel({ modelId: this.modelId }), 15_000, 'unloadModel')
  }

  private render(history: readonly Message[]): ChatMessage[] {
    const system = history.find((m) => m.role === 'system')?.content ?? ''
    const out: ChatMessage[] = [{ role: 'system', content: `${system}\n\n${this.prompt}` }, ...this.examples]
    for (const m of history) {
      const role = m.role
      if (role === 'system') continue
      // Tool results go in as user turns. The Llama 3.2 chat template has its
      // own tool role, but plain user turns behave the same on every model.
      if (role === 'tool') out.push({ role: 'user', content: `Tool result:\n${m.content}` })
      else out.push({ role, content: m.content })
    }
    return out
  }

  private complete(messages: ChatMessage[]): Promise<string> {
    const run = completion({
      modelId: this.modelId,
      history: messages,
      stream: true,
      responseFormat: { type: 'json_schema', json_schema: { name: 'agent_action', schema: this.responseSchema } },
      // temp 0 picks the most likely token every time: repeatable runs.
      generationParams: { temp: 0, predict: this.profile.maxTokens },
    })
    const drain = async (): Promise<string> => {
      for await (const _event of run.events) {
        // Drained, not printed; the agent only needs the final text.
      }
      return (await run.final).contentText
    }
    return withTimeout(drain(), this.profile.attemptTimeoutMs, 'completion', () =>
      cancel({ requestId: run.requestId }),
    )
  }
}
