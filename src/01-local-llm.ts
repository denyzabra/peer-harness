// Load a ~1B local model with the QVAC SDK, stream one
// completion to stdout, then unload and shut the SDK down.
// API checked against @qvac/sdk 0.24.0 (installed .d.ts files) and
// https://docs.qvac.tether.io/sdk/js-ts-sdk

import {
  loadModel,
  completion,
  unloadModel,
  cancel,
  close,
  LLAMA_3_2_1B_INST_Q4_0,
  type CompletionFinal,
  type CompletionRun,
} from '@qvac/sdk'
import { withTimeout } from './lib/timeout.js'

// The first run downloads the model (several hundred MB), so loading gets a
// generous budget. Later runs load from the local cache in seconds.
const LOAD_TIMEOUT_MS = 10 * 60_000
const COMPLETION_TIMEOUT_MS = 60_000
const UNLOAD_TIMEOUT_MS = 15_000
const CLOSE_TIMEOUT_MS = 15_000

const prompt = process.argv[2] ?? 'Explain what a peer-to-peer network is in two sentences.'

async function consume(run: CompletionRun): Promise<CompletionFinal> {
  // `events` is the canonical stream. `tokenStream` still works but is
  // deprecated in 0.24.
  for await (const event of run.events) {
    if (event.type === 'contentDelta') process.stdout.write(event.text)
  }
  process.stdout.write('\n')
  return run.final
}

async function main(): Promise<void> {
  let modelId: string | undefined
  try {
    console.log('[llm] loading LLAMA_3_2_1B_INST_Q4_0 (first run downloads it)...')
    const loading = loadModel({
      modelSrc: LLAMA_3_2_1B_INST_Q4_0,
      modelConfig: { ctx_size: 2048 },
      onProgress: (p) => process.stdout.write(`\r[llm] download ${p.percentage.toFixed(1)}%   `),
    })
    modelId = await withTimeout(loading, LOAD_TIMEOUT_MS, 'loadModel', () =>
      cancel({ requestId: loading.requestId }),
    )
    console.log(`\n[llm] model loaded, id=${modelId}`)

    console.log(`[llm] prompt: ${prompt}\n`)
    const started = Date.now()
    const run = completion({
      modelId,
      history: [
        { role: 'system', content: 'You are a concise technical assistant.' },
        { role: 'user', content: prompt },
      ],
      stream: true,
    })
    const final = await withTimeout(consume(run), COMPLETION_TIMEOUT_MS, 'completion', () =>
      cancel({ requestId: run.requestId }),
    )
    console.log(`[llm] done in ${Date.now() - started} ms, stopReason=${final.stopReason ?? 'unknown'}`)
    if (final.stats) console.log('[llm] stats:', final.stats)
  } catch (err) {
    console.error('[llm] failed:', err)
    process.exitCode = 1
  } finally {
    // Always release the model and the SDK worker, even after an error,
    // otherwise the Bare worker process can keep Node alive.
    if (modelId) {
      await withTimeout(unloadModel({ modelId }), UNLOAD_TIMEOUT_MS, 'unloadModel').catch((err: unknown) =>
        console.error('[llm] unload failed:', err),
      )
    }
    await withTimeout(close(), CLOSE_TIMEOUT_MS, 'close').catch((err: unknown) =>
      console.error('[llm] close failed:', err),
    )
  }
}

await main()
