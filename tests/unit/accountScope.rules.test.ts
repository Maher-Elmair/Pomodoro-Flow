import { describe, expect, it } from 'vitest'

import {
  decideLocalScope,
  decideSignedOut,
  canClaimDevice,
  decideQueueOwner,
} from '../../src/app/lib/cloud/accountScope.rules'

describe('decideLocalScope — choosing the local scope before sync', () => {
  it('asks when a different account signs in and the device still holds the previous data', () => {
    expect(
      decideLocalScope({ lastUserId: 'user-a', currentUserId: 'user-b', hasLocalData: true }),
    ).toBe('ask-foreign')
  })

  it('resets when a different account signs in and nothing the user wrote is left', () => {
    // Even an "empty" different-owner tag must not survive into the new account.
    expect(
      decideLocalScope({ lastUserId: 'user-a', currentUserId: 'user-b', hasLocalData: false }),
    ).toBe('reset')
  })

  it('asks before importing untagged guest data', () => {
    expect(
      decideLocalScope({ lastUserId: null, currentUserId: 'user-a', hasLocalData: true }),
    ).toBe('ask')
  })

  it('keeps an empty device on a first sign-in', () => {
    expect(
      decideLocalScope({ lastUserId: null, currentUserId: 'user-a', hasLocalData: false }),
    ).toBe('keep')
  })

  it('keeps data that is already tagged to the same account', () => {
    expect(
      decideLocalScope({ lastUserId: 'user-a', currentUserId: 'user-a', hasLocalData: true }),
    ).toBe('keep')
  })
})

describe('decideSignedOut — what survives a sign-out', () => {
  const base = { lastUserId: 'user-a', previousUserId: 'user-a' }

  it('clears the device copy only when the user chose to remove it and the cloud holds it', () => {
    expect(decideSignedOut({ ...base, cloudSyncEnabled: true, removeLocalData: true })).toBe(
      'reset',
    )
  })

  it('keeps the data when the user chose to keep it', () => {
    expect(decideSignedOut({ ...base, cloudSyncEnabled: true, removeLocalData: false })).toBe(
      'keep',
    )
  })

  it('never clears device-only data (sync off), even if removal was requested', () => {
    expect(decideSignedOut({ ...base, cloudSyncEnabled: false, removeLocalData: true })).toBe(
      'keep',
    )
  })

  it('never touches untagged guest data on sign-out', () => {
    expect(
      decideSignedOut({
        lastUserId: null,
        previousUserId: 'user-a',
        cloudSyncEnabled: true,
        removeLocalData: true,
      }),
    ).toBe('keep')
  })

  it('keeps data owned by a different account than the one signing out', () => {
    expect(
      decideSignedOut({
        lastUserId: 'user-a',
        previousUserId: 'user-b',
        cloudSyncEnabled: true,
        removeLocalData: true,
      }),
    ).toBe('keep')
  })
})

describe('canClaimDevice — tagging while cloud sync is off', () => {
  it('claims an empty untagged device for the account', () => {
    expect(canClaimDevice(null, false)).toBe(true)
  })

  it('leaves guest rows untagged so they need the explicit import prompt', () => {
    expect(canClaimDevice(null, true)).toBe(false)
  })

  it('never re-tags a device that belongs to another account', () => {
    expect(canClaimDevice('user-a', false)).toBe(false)
    expect(canClaimDevice('user-a', true)).toBe(false)
  })
})

describe('decideQueueOwner — whose queue a local change goes into', () => {
  const base = {
    activeUserId: null,
    syncEnabled: true,
    signInPending: false,
    deviceOwnerId: 'user-a',
  }

  it('the signed-in account', () => {
    expect(decideQueueOwner({ ...base, activeUserId: 'user-b' })).toBe('user-b')
  })

  it('signed out with the data kept: the account that owns the device, so the edit is uploaded at its next sign-in', () => {
    expect(decideQueueOwner(base)).toBe('user-a')
  })

  it('guest device (no owner): nowhere', () => {
    expect(decideQueueOwner({ ...base, deviceOwnerId: null })).toBeNull()
  })

  it('sync off: nowhere, even when signed in', () => {
    expect(decideQueueOwner({ ...base, syncEnabled: false })).toBeNull()
    expect(decideQueueOwner({ ...base, syncEnabled: false, activeUserId: 'user-b' })).toBeNull()
  })

  it('while a sign-in prompt is open: nowhere', () => {
    expect(decideQueueOwner({ ...base, signInPending: true })).toBeNull()
  })
})
