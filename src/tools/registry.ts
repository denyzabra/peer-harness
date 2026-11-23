// A tool registry: each tool declares a Zod schema for its arguments, and the
// registry validates the model's arguments against it before the tool runs.
// The tool body therefore only ever sees well-typed input.

import { z } from 'zod'
import type { ToolFn } from '../agent/loop.js'

export interface ToolDef<S extends z.ZodType> {
  name: string
  description: string
  input: S
  run(args: z.infer<S>): Promise<string>
}

/** Identity function that lets TypeScript infer `args` from the schema. */
export function defineTool<S extends z.ZodType>(def: ToolDef<S>): ToolDef<S> {
  return def
}

/** What a model (or, later, a remote agent) needs to know to call a tool. */
export interface ToolSpec {
  name: string
  description: string
  /** JSON Schema for the arguments, without the `$schema` header. */
  parameters: Record<string, unknown>
}

export class ToolArgumentsError extends Error {
  constructor(tool: string, detail: string) {
    super(`invalid arguments for ${tool}: ${detail}`)
    this.name = 'ToolArgumentsError'
  }
}

// `any` here only erases the schema type parameter so tools with different
// schemas can live in one list. Each tool is still checked by defineTool.
type AnyTool = ToolDef<any>

export class ToolRegistry {
  private readonly tools = new Map<string, AnyTool>()

  constructor(defs: readonly AnyTool[]) {
    for (const def of defs) {
      if (this.tools.has(def.name)) throw new Error(`duplicate tool name: ${def.name}`)
      this.tools.set(def.name, def)
    }
  }

  specs(): ToolSpec[] {
    return [...this.tools.values()].map((t) => {
      // io: 'input' describes what the caller may send, so fields with a
      // default (like current_time's timezone) show up as optional.
      const { $schema: _header, ...parameters } = z.toJSONSchema(t.input, { io: 'input' }) as Record<string, unknown>
      return { name: t.name, description: t.description, parameters }
    })
  }

  /** Adapt to the loop's plain `name -> function` shape, with validation in front. */
  toolFns(): Record<string, ToolFn> {
    const fns: Record<string, ToolFn> = {}
    for (const t of this.tools.values()) {
      fns[t.name] = async (args) => {
        const parsed = t.input.safeParse(args)
        if (!parsed.success) throw new ToolArgumentsError(t.name, z.prettifyError(parsed.error))
        return t.run(parsed.data)
      }
    }
    return fns
  }
}
