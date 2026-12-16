const DOWNLOAD_REVOKE_DELAY_MS = 1000

type FileShareData = {
  files: File[]
  title?: string
}

type ShareNavigator = Navigator & {
  canShare?: (data?: FileShareData) => boolean
  share?: (data?: FileShareData) => Promise<void>
}

function shareFile(blob: Blob, filename: string): File {
  return new File([blob], filename, {
    type: blob.type || 'application/octet-stream',
  })
}

/** Trigger a browser download for a blob. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // Safari can cancel the blob download if its object URL is revoked in the
  // same task as the synthetic click.
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_REVOKE_DELAY_MS)
}

/** Trigger a browser download for a text file. */
export function downloadTextFile(filename: string, text: string): void {
  downloadBlob(new Blob([text], { type: 'text/csv;charset=utf-8;' }), filename)
}

/** Whether this browser can share a file through the native share sheet. */
export function canShareBlob(blob: Blob, filename: string): boolean {
  if (typeof navigator === 'undefined') {
    return false
  }
  const share = navigator as ShareNavigator
  if (typeof share.share !== 'function' || typeof share.canShare !== 'function') {
    return false
  }
  try {
    return share.canShare({ files: [shareFile(blob, filename)] })
  } catch {
    return false
  }
}

/** Open the native share sheet for a file; rejects with AbortError on cancel. */
export async function shareBlob(blob: Blob, filename: string): Promise<void> {
  const share = navigator as ShareNavigator
  if (typeof share.share !== 'function') {
    throw new Error('Sharing is unavailable.')
  }
  await share.share({
    files: [shareFile(blob, filename)],
    title: filename,
  })
}
