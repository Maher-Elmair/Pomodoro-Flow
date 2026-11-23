import { describe, expect, it } from 'vitest'

import { shadcnImportProbe } from './shadcn-import-probe'

describe('shadcn-style @/ imports resolve via tsconfig paths', () => {
  it('loads cn from the utils alias target', () => {
    expect(typeof shadcnImportProbe).toBe('string')
  })
})
