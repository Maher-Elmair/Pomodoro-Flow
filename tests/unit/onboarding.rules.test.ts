import { describe, expect, it } from 'vitest'

import {
  DEFAULT_ONBOARDING_RECORD,
  ONBOARDING_STEP_COUNT,
  SAMPLE_TASKS,
  clampStep,
  placeNearPointer,
  parseOnboardingRecord,
  placeTourCard,
  shouldAutoStartOnboarding,
  tourKeyDecision,
  tourScrollTop,
  TOUR_TOP_CLEARANCE,
} from '../../src/app/domain/onboarding/onboarding.rules'

describe('parseOnboardingRecord', () => {
  it('returns a fresh record for missing or broken data', () => {
    expect(parseOnboardingRecord(null)).toEqual(DEFAULT_ONBOARDING_RECORD)
    expect(parseOnboardingRecord('not json')).toEqual(DEFAULT_ONBOARDING_RECORD)
    expect(parseOnboardingRecord('null')).toEqual(DEFAULT_ONBOARDING_RECORD)
  })

  it('keeps a valid status and only string ids', () => {
    const raw = JSON.stringify({ status: 'skipped', sampleTaskIds: ['a', 1, 'b', null] })
    expect(parseOnboardingRecord(raw)).toEqual({ status: 'skipped', sampleTaskIds: ['a', 'b'] })
  })

  it('falls back to pending for an unknown status', () => {
    expect(parseOnboardingRecord(JSON.stringify({ status: 'weird' })).status).toBe('pending')
  })
})

describe('shouldAutoStartOnboarding', () => {
  it('starts only for a brand new user', () => {
    expect(shouldAutoStartOnboarding({ status: 'pending', taskCount: 0, sessionCount: 0 })).toBe(
      true,
    )
  })

  it('does not start after the tour was finished or skipped', () => {
    expect(shouldAutoStartOnboarding({ status: 'completed', taskCount: 0, sessionCount: 0 })).toBe(
      false,
    )
    expect(shouldAutoStartOnboarding({ status: 'skipped', taskCount: 0, sessionCount: 0 })).toBe(
      false,
    )
  })

  it('does not interrupt a user who already has data', () => {
    expect(shouldAutoStartOnboarding({ status: 'pending', taskCount: 2, sessionCount: 0 })).toBe(
      false,
    )
    expect(shouldAutoStartOnboarding({ status: 'pending', taskCount: 0, sessionCount: 5 })).toBe(
      false,
    )
  })
})

describe('clampStep', () => {
  it('stays inside the tour', () => {
    expect(clampStep(-3)).toBe(0)
    expect(clampStep(99)).toBe(ONBOARDING_STEP_COUNT - 1)
    expect(clampStep(2.9)).toBe(2)
    expect(clampStep(Number.NaN)).toBe(0)
  })
})

describe('SAMPLE_TASKS', () => {
  it('has valid, distinct example tasks', () => {
    expect(SAMPLE_TASKS.length).toBe(3)
    expect(new Set(SAMPLE_TASKS.map((t) => t.title)).size).toBe(SAMPLE_TASKS.length)
    for (const t of SAMPLE_TASKS) {
      expect(t.title.length).toBeGreaterThan(0)
      expect(t.estimatedPomodoros).toBeGreaterThan(0)
    }
  })
})

describe('placeTourCard', () => {
  const vw = 1280
  const vh = 800
  const cw = 368
  const ch = 280

  it('docks the card at the bottom when there is no target', () => {
    const p = placeTourCard(null, vw, vh, cw, ch)
    expect(p.side).toBe('dock')
    expect(p.x).toBe((vw - cw) / 2)
    expect(p.y).toBe(vh - ch - 16)
  })

  it('places the card below a target that leaves room underneath', () => {
    const p = placeTourCard({ x: 100, y: 100, w: 400, h: 100 }, vw, vh, cw, ch)
    expect(p.side).toBe('bottom')
    expect(p.y).toBe(100 + 100 + 14)
  })

  it('places the card above when there is no room below', () => {
    const p = placeTourCard({ x: 100, y: 600, w: 400, h: 120 }, vw, vh, cw, ch)
    expect(p.side).toBe('top')
    expect(p.y + ch).toBeLessThanOrEqual(600)
  })

  it('puts the card beside a large panel when there is room on its side', () => {
    const p = placeTourCard({ x: 40, y: 300, w: 600, h: 300 }, vw, vh, cw, ch)
    expect(p.side).toBe('right')
    expect(p.x).toBe(40 + 600 + 14)
  })

  it('uses the left side of a large panel at the right edge', () => {
    const p = placeTourCard({ x: 700, y: 300, w: 560, h: 300 }, vw, vh, cw, ch)
    expect(p.side).toBe('left')
    expect(p.x + cw).toBeLessThanOrEqual(700)
  })

  it('moves the card to the side for a target that fills the height', () => {
    const p = placeTourCard({ x: 40, y: 20, w: 400, h: 760 }, vw, vh, cw, ch)
    expect(p.side).toBe('right')
    expect(p.x).toBeGreaterThanOrEqual(40 + 400)
  })

  it('docks the card when nothing fits', () => {
    const p = placeTourCard({ x: 10, y: 10, w: 1260, h: 780 }, vw, vh, cw, ch)
    expect(p.side).toBe('dock')
    expect(p.y).toBe(vh - ch - 16)
  })

  it('always docks on small screens and stays inside the viewport', () => {
    const p = placeTourCard({ x: 8, y: 100, w: 300, h: 200 }, 360, 640, 328, 300)
    expect(p.side).toBe('dock')
    expect(p.x).toBeGreaterThanOrEqual(0)
    expect(p.x + 328).toBeLessThanOrEqual(360)
  })

  it('keeps the card inside the viewport horizontally', () => {
    const p = placeTourCard({ x: 1200, y: 100, w: 70, h: 60 }, vw, vh, cw, ch)
    expect(p.x + cw).toBeLessThanOrEqual(vw)
    expect(p.x).toBeGreaterThanOrEqual(0)
  })
})

describe('placeNearPointer', () => {
  const vw = 1280
  const vh = 800

  it('sits right next to the pointer, like a tooltip', () => {
    expect(placeNearPointer(200, 200, vw, vh, 260, 140)).toEqual({ x: 214, y: 218 })
  })

  it('flips to the left and above near the bottom-right corner', () => {
    const p = placeNearPointer(1250, 780, vw, vh, 260, 140)
    expect(p.x + 260).toBeLessThanOrEqual(1250)
    expect(p.y + 140).toBeLessThanOrEqual(780)
  })

  it('never leaves the viewport', () => {
    for (const [px, py] of [
      [0, 0],
      [vw, vh],
      [vw, 0],
      [0, vh],
    ]) {
      const p = placeNearPointer(px, py, vw, vh, 260, 140)
      expect(p.x).toBeGreaterThanOrEqual(0)
      expect(p.y).toBeGreaterThanOrEqual(0)
      expect(p.x + 260).toBeLessThanOrEqual(vw)
      expect(p.y + 140).toBeLessThanOrEqual(vh)
    }
  })
})

describe('tourKeyDecision', () => {
  const base = {
    code: 'KeyS',
    key: 's',
    hasModifier: false,
    inTarget: false,
    inControls: false,
    allowedCodes: ['KeyN'] as readonly string[],
  }

  it('blocks page shortcuts', () => {
    expect(tourKeyDecision(base)).toBe('block')
    expect(tourKeyDecision({ ...base, code: 'Space', key: ' ' })).toBe('block')
  })

  it('allows keys typed inside the highlighted element or the tour controls', () => {
    expect(tourKeyDecision({ ...base, inTarget: true })).toBe('allow')
    expect(tourKeyDecision({ ...base, inControls: true })).toBe('allow')
  })

  it('allows the shortcut the step teaches, but not with a modifier', () => {
    expect(tourKeyDecision({ ...base, code: 'KeyN', key: 'n' })).toBe('allow')
    expect(tourKeyDecision({ ...base, code: 'KeyN', key: 'n', hasModifier: true })).toBe('block')
  })

  it('lets Tab and bare modifiers through', () => {
    expect(tourKeyDecision({ ...base, code: 'Tab', key: 'Tab' })).toBe('allow')
    expect(tourKeyDecision({ ...base, code: 'ShiftLeft', key: 'Shift' })).toBe('allow')
  })
})

describe('tourScrollTop', () => {
  const base = { scrollY: 0, targetY: 600, targetH: 300, vh: 800, vw: 1280, maxScroll: 3000 }

  it('keeps a small target below the header with room for the card', () => {
    const top = tourScrollTop(base)
    const targetYAfter = base.targetY - (top - base.scrollY)
    expect(targetYAfter).toBeGreaterThanOrEqual(TOUR_TOP_CLEARANCE)
    expect(targetYAfter + base.targetH).toBeLessThan(base.vh)
  })

  it('aligns a target taller than the screen just below the header', () => {
    const top = tourScrollTop({ ...base, targetH: 1200 })
    expect(base.targetY - top).toBe(TOUR_TOP_CLEARANCE)
  })

  it('never scrolls past the ends of the page', () => {
    expect(tourScrollTop({ ...base, targetY: 20 })).toBe(0)
    expect(tourScrollTop({ ...base, targetY: 5000, maxScroll: 900 })).toBe(900)
  })

  it('docks to the top clearance on small screens', () => {
    const top = tourScrollTop({ ...base, vw: 375 })
    expect(base.targetY - top).toBe(TOUR_TOP_CLEARANCE)
  })
})
