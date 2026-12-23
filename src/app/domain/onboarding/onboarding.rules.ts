// Onboarding rules: pure logic for the first-run tour (no React, no DOM, no store access),
// so it can be unit tested on its own.

import type { Task } from '../tasks/task.types'

/** localStorage key. The tour state is per device on purpose: it is not synced. */
export const ONBOARDING_STORAGE_KEY = 'pomodoroflow-onboarding'

/** Number of steps of the tour (the component defines their content). */
/**
 * Window event the tour uses to hold the floating header open while it points at it.
 * `detail` is true to open and pin the menu, false to release it.
 */
export const ONBOARDING_HEADER_FLOAT_EVENT = 'onboarding:header-float'

export const ONBOARDING_STEP_COUNT = 16

export type OnboardingStatus = 'pending' | 'completed' | 'skipped'

export interface OnboardingRecord {
  status: OnboardingStatus
  /** Ids of the example tasks the tour added, so they can be removed again. */
  sampleTaskIds: string[]
}

export const DEFAULT_ONBOARDING_RECORD: OnboardingRecord = { status: 'pending', sampleTaskIds: [] }

const STATUSES: readonly OnboardingStatus[] = ['pending', 'completed', 'skipped']

/** Reads a stored record. Anything unreadable falls back to a fresh "pending" record. */
export function parseOnboardingRecord(raw: string | null): OnboardingRecord {
  if (!raw) return { ...DEFAULT_ONBOARDING_RECORD }
  try {
    const v = JSON.parse(raw) as Partial<OnboardingRecord> | null
    const status = STATUSES.includes(v?.status as OnboardingStatus)
      ? (v?.status as OnboardingStatus)
      : 'pending'
    const ids = Array.isArray(v?.sampleTaskIds)
      ? v.sampleTaskIds.filter((id): id is string => typeof id === 'string')
      : []
    return { status, sampleTaskIds: ids }
  } catch {
    return { ...DEFAULT_ONBOARDING_RECORD }
  }
}

export interface AutoStartInput {
  status: OnboardingStatus
  taskCount: number
  /** Number of finished focus sessions recorded on this device. */
  sessionCount: number
}

/**
 * The tour starts by itself only for a brand new user: never finished or skipped before,
 * no tasks and no recorded sessions. Anyone with data (for example after a sign-in pulled
 * their account) is not interrupted; they can still start the tour from the settings.
 */
export function shouldAutoStartOnboarding({
  status,
  taskCount,
  sessionCount,
}: AutoStartInput): boolean {
  return status === 'pending' && taskCount === 0 && sessionCount === 0
}

/** Keeps a step index inside the tour. */
export function clampStep(index: number, count = ONBOARDING_STEP_COUNT): number {
  if (!Number.isFinite(index)) return 0
  return Math.min(Math.max(Math.trunc(index), 0), count - 1)
}

export type SampleTask = Pick<
  Task,
  'title' | 'description' | 'priority' | 'category' | 'estimatedPomodoros'
>

/** Example tasks that make the first screen useful. All are normal tasks the user can edit. */
export const SAMPLE_TASKS: readonly SampleTask[] = [
  {
    title: 'Plan your day',
    description: 'Pick the three things that matter most today.',
    priority: 'medium',
    category: 'personal',
    estimatedPomodoros: 1,
  },
  {
    title: 'Read for 25 minutes',
    description: 'One focused session, no phone.',
    priority: 'low',
    category: 'study',
    estimatedPomodoros: 1,
  },
  {
    title: 'Write the first draft',
    description: 'Big work is easier in several short sessions.',
    priority: 'high',
    category: 'work',
    estimatedPomodoros: 3,
  },
]

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export type CardSide = 'bottom' | 'top' | 'right' | 'left' | 'dock'

export interface CardPlacement {
  x: number
  y: number
  side: CardSide
}

/** Viewports narrower than this always dock the card at the bottom. */
export const TOUR_DOCK_BREAKPOINT = 640

const clamp = (v: number, min: number, max: number) =>
  Math.min(Math.max(v, min), Math.max(min, max))

/**
 * Where the tour card goes relative to the highlighted box (viewport coordinates).
 * Preferred order: below, above, right, left. If nothing fits (a target taller than the
 * screen) or the screen is small, the card docks to the bottom (above `bottomInset`, e.g. a
 * fixed bar). Without a target it docks too.
 */
/** Height from which a highlighted panel counts as large (its card is placed beside it). */
const TALL_TARGET = 140

export function placeTourCard(
  target: Box | null,
  vw: number,
  vh: number,
  cardW: number,
  cardH: number,
  margin = 16,
  gap = 14,
  bottomInset = 0,
): CardPlacement {
  const centerX = (vw - cardW) / 2
  const dock: CardPlacement = { x: centerX, y: vh - cardH - margin - bottomInset, side: 'dock' }
  // No target (welcome and final step) or a small screen: a small card at the bottom edge.
  if (!target || vw < TOUR_DOCK_BREAKPOINT) return dock

  const left = clamp(target.x + target.w / 2 - cardW / 2, margin, vw - cardW - margin)
  const top = clamp(target.y + target.h / 2 - cardH / 2, margin, vh - cardH - margin)
  const below = vh - (target.y + target.h)
  const above = target.y
  const right = vw - (target.x + target.w)
  const leftSpace = target.x
  const need = cardH + gap + margin

  const sideRight: CardPlacement = { x: target.x + target.w + gap, y: top, side: 'right' }
  const sideLeft: CardPlacement = { x: target.x - gap - cardW, y: top, side: 'left' }
  const roomRight = right >= cardW + gap + margin
  const roomLeft = leftSpace >= cardW + gap + margin

  // A large panel gets its card beside it when there is room, so the card never covers or
  // stretches the page below. A small target (a button) gets it above or below.
  if (target.h >= TALL_TARGET) {
    if (roomRight) return sideRight
    if (roomLeft) return sideLeft
  }
  if (below >= need) return { x: left, y: target.y + target.h + gap, side: 'bottom' }
  if (above >= need) return { x: left, y: target.y - gap - cardH, side: 'top' }
  if (roomRight) return sideRight
  if (roomLeft) return sideLeft
  return dock
}

/**
 * Card position next to the pointer, exactly like a tooltip: a little down and to the right of
 * it, flipped to the other side when it would leave the screen, then clamped inside the viewport.
 */
export function placeNearPointer(
  px: number,
  py: number,
  vw: number,
  vh: number,
  cardW: number,
  cardH: number,
  offsetX = 14,
  offsetY = 18,
  margin = 8,
): { x: number; y: number } {
  let x = px + offsetX
  let y = py + offsetY
  if (x + cardW + margin > vw) x = px - offsetX - cardW
  if (y + cardH + margin > vh) y = py - 12 - cardH
  return { x: clamp(x, margin, vw - cardW - margin), y: clamp(y, margin, vh - cardH - margin) }
}

export interface KeyInput {
  code: string
  key: string
  hasModifier: boolean
  /** The key press comes from inside the highlighted element (typing, a focused button...). */
  inTarget: boolean
  /** The key press comes from the tour's own controls. */
  inControls: boolean
  /** Key codes of the app shortcuts this step asks the user to try. */
  allowedCodes: readonly string[]
}

const PASSIVE_KEYS = new Set(['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock'])

/**
 * While the tour runs only the highlighted element and the tour itself can be used. A key press
 * is let through when it comes from either of them, when it is a bare modifier or Tab, or when
 * it is the shortcut the current step is teaching. Everything else is blocked.
 */
export function tourKeyDecision(i: KeyInput): 'allow' | 'block' {
  if (i.inControls || i.inTarget) return 'allow'
  if (PASSIVE_KEYS.has(i.key)) return 'allow'
  if (!i.hasModifier && i.allowedCodes.includes(i.code)) return 'allow'
  return 'block'
}

export interface ScrollInput {
  scrollY: number
  /** Top edge of the target in the viewport. */
  targetY: number
  targetH: number
  vh: number
  vw: number
  /** Largest value `scrollY` can reach (document height minus viewport height). */
  maxScroll: number
  /** Height of the card that will sit next to the target. */
  cardH?: number
}

/** Smallest distance kept above the target: clears the sticky header plus a little air. */
export const TOUR_TOP_CLEARANCE = 84

/**
 * The scroll position that puts the target where the tour wants it: below the sticky header, with
 * room for the card when the target is small, and never beyond what the page can scroll.
 */
export function tourScrollTop({
  scrollY,
  targetY,
  targetH,
  vh,
  vw,
  maxScroll,
  cardH = 150,
}: ScrollInput): number {
  const small = vw < TOUR_DOCK_BREAKPOINT
  const wanted = small
    ? TOUR_TOP_CLEARANCE
    : Math.max(TOUR_TOP_CLEARANCE, Math.min((vh - targetH - cardH) / 2, vh * 0.25))
  return clamp(scrollY + targetY - wanted, 0, Math.max(0, maxScroll))
}
