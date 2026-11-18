// Minimal type declarations for Holepunch modules that ship without types.
// Only the parts of the API this repo uses are declared. Each member below
// comes from the Hyperswarm reference at
// https://docs.pears.com/p2p/reference/building-blocks/hyperswarm.md (v4.17.2).
// b4a ships its own index.d.ts, so it is not declared here.

declare module 'hyperswarm' {
  // The connection is a NoiseSecretStream (a streamx Duplex), not a Node
  // stream.Duplex, so we declare only the methods and events we call.
  export interface SwarmConnection {
    write(data: Uint8Array | string): boolean
    end(data?: Uint8Array | string): void
    destroy(err?: Error): void
    on(event: 'data', listener: (data: Uint8Array) => void): this
    on(event: 'error', listener: (err: Error) => void): this
    on(event: 'close', listener: () => void): this
  }

  export interface PeerInfo {
    /** The peer's Noise public key (32 bytes). */
    publicKey: Uint8Array
    /** Topics this peer was found on. Only set when we connected in client mode. */
    topics: Uint8Array[]
    prioritized: boolean
    ban(banStatus?: boolean): void
  }

  export interface PeerDiscovery {
    /** Resolves once the topic is fully announced. Only relevant in server mode. */
    flushed(): Promise<void>
    refresh(opts?: { client?: boolean; server?: boolean; limit?: number }): Promise<void>
    destroy(): Promise<void>
  }

  export interface HyperswarmOptions {
    keyPair?: { publicKey: Uint8Array; secretKey: Uint8Array }
    seed?: Uint8Array
    maxPeers?: number
    firewall?: (remotePublicKey: Uint8Array, payload: unknown) => boolean
  }

  export default class Hyperswarm {
    constructor(opts?: HyperswarmOptions)
    keyPair: { publicKey: Uint8Array; secretKey: Uint8Array }
    connections: Set<SwarmConnection>
    join(topic: Uint8Array, opts?: { server?: boolean; client?: boolean; limit?: number }): PeerDiscovery
    leave(topic: Uint8Array): Promise<void>
    flush(): Promise<void>
    destroy(opts?: { force?: boolean }): Promise<void>
    on(event: 'connection', listener: (conn: SwarmConnection, info: PeerInfo) => void): this
    on(event: 'update', listener: () => void): this
  }
}

// Untyped until the durable run log starts using them.
declare module 'hypercore'
declare module 'corestore'
