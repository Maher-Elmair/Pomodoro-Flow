import { describe, it, expect } from 'vitest'
import { remoteSettingsWin } from '@/app/lib/cloud/settingsLww'

describe('remoteSettingsWin', () => {
  it('keeps a newer local edit', () => {
    expect(remoteSettingsWin('2026-10-28T10:00:05Z', '2026-10-28T10:00:00Z')).toBe(false)
  })
  it('accepts a newer remote edit', () => {
    expect(remoteSettingsWin('2026-10-28T10:00:00Z', '2026-10-28T10:00:05Z')).toBe(true)
  })
  it('accepts equal timestamps (our own echo)', () => {
    expect(remoteSettingsWin('2026-10-28T10:00:00Z', '2026-10-28T10:00:00Z')).toBe(true)
  })
})
