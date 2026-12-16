import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  canShareBlob,
  downloadBlob,
  shareBlob,
} from '../src/import-export/download'

const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL

function restoreUrl() {
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: originalCreateObjectURL,
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: originalRevokeObjectURL,
  })
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  restoreUrl()
  Reflect.deleteProperty(navigator, 'canShare')
  Reflect.deleteProperty(navigator, 'share')
})

describe('Safari-safe downloads', () => {
  it('waits before revoking the object URL after a download click', () => {
    vi.useFakeTimers()
    const create = vi.fn().mockReturnValue('blob:download')
    const revoke = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: create,
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revoke,
    })
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined)

    downloadBlob(new Blob(['a,b'], { type: 'text/csv' }), 'export.csv')

    expect(click).toHaveBeenCalledTimes(1)
    expect(revoke).not.toHaveBeenCalled()
    vi.advanceTimersByTime(999)
    expect(revoke).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(revoke).toHaveBeenCalledWith('blob:download')
  })

  it('shares a file through the native share sheet when available', async () => {
    const canShare = vi.fn().mockReturnValue(true)
    const share = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: canShare,
    })
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: share,
    })
    const blob = new Blob(['zip'], { type: 'application/zip' })

    expect(canShareBlob(blob, 'backup.zip')).toBe(true)
    await shareBlob(blob, 'backup.zip')

    expect(share).toHaveBeenCalledWith({
      files: [expect.any(File)],
      title: 'backup.zip',
    })
    const data = share.mock.calls[0]?.[0] as { files: File[] }
    expect(data.files[0]?.name).toBe('backup.zip')
    expect(data.files[0]?.type).toBe('application/zip')
  })
})
