import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

// Vitest runs with the frontend package as the working directory.
const frontendDir = process.cwd()
const publicDir = resolve(frontendDir, 'public')

type ManifestIcon = {
  src: string
  sizes: string
  type: string
  purpose?: string
}

type Manifest = {
  id: string
  name: string
  short_name: string
  description: string
  lang: string
  start_url: string
  scope: string
  display: string
  display_override?: string[]
  background_color: string
  theme_color: string
  icons: ManifestIcon[]
  shortcuts?: Array<{
    name: string
    url: string
    icons?: ManifestIcon[]
  }>
}

const manifest = JSON.parse(
  readFileSync(resolve(publicDir, 'manifest.webmanifest'), 'utf8'),
) as Manifest

const html = readFileSync(resolve(frontendDir, 'index.html'), 'utf8')

function readPngSize(src: string): { width: number; height: number } {
  const bytes = readFileSync(resolve(publicDir, src.replace(/^\//, '')))
  expect(bytes.subarray(1, 4).toString('ascii')).toBe('PNG')
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

function purposes(icon: ManifestIcon): string[] {
  return (icon.purpose ?? 'any').split(/\s+/)
}

function iconFor(size: number, purpose: 'any' | 'maskable'): ManifestIcon {
  const icon = manifest.icons.find(
    (candidate) =>
      candidate.sizes === `${size}x${size}` && purposes(candidate).includes(purpose),
  )
  if (!icon) {
    throw new Error(`manifest is missing a ${purpose} ${size}x${size} icon`)
  }
  return icon
}

describe('web app manifest', () => {
  it('declares the fields browsers require for installation', () => {
    expect(manifest.id).toBe('/')
    expect(manifest.name).toBe('OdoJournal - Car Logger')
    expect(manifest.short_name.length).toBeGreaterThan(0)
    expect(manifest.description.length).toBeGreaterThan(0)
    expect(manifest.lang).toBe('en')
    expect(manifest.start_url).toBe('/')
    expect(manifest.scope).toBe('/')
    expect(['fullscreen', 'standalone', 'minimal-ui']).toContain(manifest.display)
    expect(manifest.display_override).toContain('standalone')
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i)
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('ships any-purpose icons at 192 and 512 pixels', () => {
    for (const size of [192, 512]) {
      const icon = iconFor(size, 'any')
      expect(icon.type).toBe('image/png')
      expect(readPngSize(icon.src)).toEqual({ width: size, height: size })
    }
  })

  it('ships maskable icons at 192 and 512 pixels', () => {
    for (const size of [192, 512]) {
      const icon = iconFor(size, 'maskable')
      expect(icon.type).toBe('image/png')
      expect(readPngSize(icon.src)).toEqual({ width: size, height: size })
    }
  })

  it('references icon files that exist on disk', () => {
    for (const icon of manifest.icons) {
      expect(() => readPngSize(icon.src)).not.toThrow()
    }
  })

  it('ships quick-action shortcuts for logging', () => {
    const shortcuts = manifest.shortcuts ?? []
    expect(shortcuts.map((shortcut) => shortcut.name)).toEqual([
      'Log fill-up',
      'Log service',
      'Add vehicle',
    ])
    expect(shortcuts.map((shortcut) => shortcut.url)).toEqual([
      '/?add=fill-up',
      '/?add=service',
      '/vehicles/new',
    ])
    for (const shortcut of shortcuts) {
      for (const icon of shortcut.icons ?? []) {
        expect(() => readPngSize(icon.src)).not.toThrow()
      }
    }
  })
})

describe('document metadata', () => {
  it('links the manifest and the Apple touch icon', () => {
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
    expect(html).toContain(
      '<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />',
    )
  })

  it('declares the standalone/mobile app metadata', () => {
    expect(html).toContain('<meta name="mobile-web-app-capable" content="yes" />')
    expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />')
    expect(html).toContain('name="apple-mobile-web-app-title" content="OdoJournal"')
  })

  it('opts into safe-area insets on notched devices', () => {
    expect(html).toContain('viewport-fit=cover')
  })

  it('themes the browser chrome to match the app', () => {
    expect(html).toContain('name="theme-color" content="#0e1114"')
  })
})
