import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function aliasToFs(aliasPath: string): string {
  if (!aliasPath.startsWith('@/')) {
    throw new Error(`expected @/ alias, got ${aliasPath}`)
  }
  return path.join(repoRoot, 'src', aliasPath.slice(2))
}

function pathExists(p: string): boolean {
  try {
    readFileSync(p)
    return true
  } catch {
    try {
      readFileSync(p + '.ts')
      return true
    } catch {
      return false
    }
  }
}

describe('components.json — shadcn aliases match src layout', () => {
  it('points components, ui, utils, hooks, and lib at existing paths', () => {
    const config = JSON.parse(readFileSync(path.join(repoRoot, 'components.json'), 'utf8')) as {
      aliases: Record<string, string>
    }

    const { aliases } = config
    expect(aliases.components).toBe('@/app/components')
    expect(aliases.ui).toBe('@/app/components/ui')
    expect(aliases.utils).toBe('@/app/components/ui/utils')
    expect(aliases.hooks).toBe('@/app/hooks')
    expect(aliases.lib).toBe('@/lib')

    expect(pathExists(aliasToFs(aliases.utils))).toBe(true)

    const uiDir = aliasToFs(aliases.ui)
    expect(pathExists(path.join(uiDir, 'button.tsx'))).toBe(true)

    const componentsDir = aliasToFs(aliases.components)
    expect(existsSync(componentsDir) && statSync(componentsDir).isDirectory()).toBe(true)

    expect(pathExists(path.join(aliasToFs(aliases.hooks), 'useAuthSession.ts'))).toBe(true)
    expect(pathExists(path.join(aliasToFs(aliases.lib), 'error-reporting.ts'))).toBe(true)
  })
})
