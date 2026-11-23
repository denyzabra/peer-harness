// Three local tools. They are deliberately small and deterministic (apart from
// the clock) so they are easy to evaluate later, and each has a way to fail
// that the model has to recover from.

import { z } from 'zod'
import { defineTool } from './registry.js'

export const calculator = defineTool({
  name: 'calculator',
  description: 'Apply one arithmetic operation to two numbers.',
  input: z.object({
    op: z.enum(['add', 'subtract', 'multiply', 'divide']),
    a: z.number(),
    b: z.number(),
  }),
  async run({ op, a, b }) {
    if (op === 'divide' && b === 0) throw new Error('division by zero')
    const result = { add: a + b, subtract: a - b, multiply: a * b, divide: a / b }[op]
    return String(result)
  },
})

export const currentTime = defineTool({
  name: 'current_time',
  description: 'Current date and time in an IANA time zone such as "Europe/Zurich". Defaults to UTC.',
  input: z.object({ timezone: z.string().default('UTC') }),
  async run({ timezone }) {
    // Intl throws a RangeError for an unknown time zone; the loop turns that
    // into a tool error the model can read.
    return new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'long', timeZone: timezone }).format(
      new Date(),
    )
  },
})

export const textStats = defineTool({
  name: 'text_stats',
  description: 'Count characters, words and lines in a piece of text.',
  input: z.object({ text: z.string().max(20_000) }),
  async run({ text }) {
    const words = text.trim() === '' ? 0 : text.trim().split(/\s+/).length
    return JSON.stringify({ characters: text.length, words, lines: text.split('\n').length })
  },
})

export const localTools = [calculator, currentTime, textStats]
