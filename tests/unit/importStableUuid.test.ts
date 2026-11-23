import { describe, expect, it } from 'vitest'

import { importStableUuid } from '../../src/app/lib/cloud/importStableUuid'

describe('importStableUuid', () => {
  it('is stable for the same legacy id and kind', () => {
    const a = importStableUuid('task', 'legacy-task-1')
    const b = importStableUuid('task', 'legacy-task-1')
    expect(a).toBe(b)
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/i)
  })

  it('differs by kind for the same legacy string', () => {
    expect(importStableUuid('task', 'x')).not.toBe(importStableUuid('notification', 'x'))
  })
})
