import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

// Vitest runs with the frontend package as the working directory.
const frontendDir = process.cwd()
const css = readFileSync(resolve(frontendDir, 'src/App.css'), 'utf8')
const html = readFileSync(resolve(frontendDir, 'index.html'), 'utf8')

describe('iOS form control zoom', () => {
  it('keeps inputs, selects, and textareas at 16px on iOS', () => {
    const block = css.match(
      /@supports\s*\(-webkit-touch-callout:\s*none\)\s*\{([\s\S]*?)\n\}/,
    )
    expect(block).not.toBeNull()
    expect(block?.[1]).toMatch(/input[\s\S]*select[\s\S]*textarea/)
    expect(block?.[1]).toMatch(/font-size:\s*16px/)
  })

  it('does not disable pinch zoom in the viewport meta', () => {
    expect(html).not.toMatch(/user-scalable\s*=\s*no/i)
    expect(html).not.toMatch(/maximum-scale\s*=\s*1\b/i)
  })
})
