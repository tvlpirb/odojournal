import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  publishLocalWriteSignal,
  resetLocalWriteSignalForTests,
  subscribeToLocalWriteSignals,
} from '../src/local/write-signal'

class FakeBroadcastChannel {
  static instances: FakeBroadcastChannel[] = []
  name: string
  listeners = new Set<(event: MessageEvent) => void>()
  closed = false

  constructor(name: string) {
    this.name = name
    FakeBroadcastChannel.instances.push(this)
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    if (type === 'message') {
      this.listeners.add(listener)
    }
  }

  removeEventListener(type: string, listener: (event: MessageEvent) => void) {
    if (type === 'message') {
      this.listeners.delete(listener)
    }
  }

  postMessage(data: unknown) {
    for (const instance of FakeBroadcastChannel.instances) {
      if (instance === this || instance.name !== this.name || instance.closed) {
        continue
      }
      for (const listener of instance.listeners) {
        listener({ data } as MessageEvent)
      }
    }
  }

  close() {
    this.closed = true
  }
}

afterEach(() => {
  resetLocalWriteSignalForTests()
  FakeBroadcastChannel.instances = []
  vi.unstubAllGlobals()
})

describe('cross-tab local write signals', () => {
  it('broadcasts writes through BroadcastChannel', () => {
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel)
    const listener = vi.fn()
    const unsubscribe = subscribeToLocalWriteSignals(listener)

    publishLocalWriteSignal()

    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    publishLocalWriteSignal()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('falls back to storage events without BroadcastChannel', () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const listener = vi.fn()
    const unsubscribe = subscribeToLocalWriteSignals(listener)

    window.dispatchEvent(
      new StorageEvent('storage', { key: 'odojournal.localWrite.123' }),
    )
    window.dispatchEvent(new StorageEvent('storage', { key: 'other.key' }))

    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'odojournal.localWrite.456' }),
    )
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
