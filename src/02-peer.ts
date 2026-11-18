// A minimal Hyperswarm peer. Run it in two terminals with
// the same topic name and the two processes find each other through the DHT,
// open an encrypted connection and exchange messages. Lines typed on stdin are
// sent to every connected peer.
// API checked against https://docs.pears.com/p2p/reference/building-blocks/hyperswarm.md

import { createHash } from 'node:crypto'
import b4a from 'b4a'
import Hyperswarm, { type SwarmConnection } from 'hyperswarm'
import { withTimeout } from './lib/timeout.js'

const ANNOUNCE_TIMEOUT_MS = 30_000
const SHUTDOWN_TIMEOUT_MS = 10_000
const NO_PEER_WARNING_MS = 60_000

// A topic must be exactly 32 bytes. Hashing a human readable name with
// SHA-256 gives 32 bytes and lets both terminals derive the same topic.
const topicName = process.argv[2] ?? 'peer-harness-demo'
const topic = createHash('sha256').update(topicName).digest()

const swarm = new Hyperswarm()
const shortKey = (key: Uint8Array): string => b4a.toString(key, 'hex').slice(0, 8)
const me = shortKey(swarm.keyPair.publicKey)

swarm.on('connection', (conn: SwarmConnection, info) => {
  const peer = shortKey(info.publicKey)
  console.log(`[${me}] connected to ${peer} (total ${swarm.connections.size})`)
  conn.write(`hello from ${me}`)

  conn.on('data', (data) => console.log(`[${me}] <- ${peer}: ${b4a.toString(data)}`))
  // Errors such as ECONNRESET are normal when the other side exits. Without
  // this listener an 'error' event would crash the process.
  conn.on('error', (err) => console.error(`[${me}] connection ${peer} error: ${err.message}`))
  conn.on('close', () => console.log(`[${me}] ${peer} disconnected (total ${swarm.connections.size})`))
})

process.stdin.on('data', (line: Buffer) => {
  const text = line.toString().trim()
  if (!text) return
  for (const conn of swarm.connections) conn.write(text)
})

let shuttingDown = false
async function shutdown(code: number): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`[${me}] shutting down...`)
  try {
    await withTimeout(swarm.destroy(), SHUTDOWN_TIMEOUT_MS, 'swarm.destroy')
  } catch (err) {
    console.error(`[${me}] graceful shutdown failed:`, err)
    code = code || 1
  }
  process.exit(code)
}
process.on('SIGINT', () => void shutdown(0))
process.on('SIGTERM', () => void shutdown(0))

async function main(): Promise<void> {
  console.log(`[${me}] joining topic "${topicName}" (${b4a.toString(topic, 'hex').slice(0, 16)}...)`)
  // server: announce ourselves on the DHT. client: look up and dial others.
  // Both are true so either terminal can find the other.
  const discovery = swarm.join(topic, { server: true, client: true })
  await withTimeout(discovery.flushed(), ANNOUNCE_TIMEOUT_MS, 'topic announce')
  console.log(`[${me}] announced, waiting for peers. Type a line to send it. Ctrl+C to quit.`)

  setTimeout(() => {
    if (swarm.connections.size === 0) {
      console.warn(`[${me}] no peers after ${NO_PEER_WARNING_MS / 1000}s. Is the other terminal using the same topic?`)
    }
  }, NO_PEER_WARNING_MS).unref()
}

main().catch(async (err: unknown) => {
  console.error(`[${me}] failed:`, err)
  await shutdown(1)
})
