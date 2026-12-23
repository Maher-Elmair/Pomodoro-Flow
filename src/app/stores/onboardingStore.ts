import { create } from 'zustand'
import {
  DEFAULT_ONBOARDING_RECORD,
  ONBOARDING_STEP_COUNT,
  ONBOARDING_STORAGE_KEY,
  SAMPLE_TASKS,
  clampStep,
  parseOnboardingRecord,
  type OnboardingRecord,
  type OnboardingStatus,
} from '../domain/onboarding/onboarding.rules'
import { useStore } from './useStore'

// State of the first-run tour. Kept apart from the main store on purpose: it is per device,
// never synced and never part of a backup. Only the small `record` is written to localStorage.

interface OnboardingState {
  record: OnboardingRecord
  /** True while the tour is on screen. */
  running: boolean
  /** 'welcome' is the opening question; 'tour' is the guided steps. */
  phase: 'welcome' | 'tour'
  step: number
  /** Counts every arrival at a step, so a step visited again starts fresh. */
  visit: number
  /** What the app looked like when the current step began; interactive steps compare to it. */
  baseline: { tasks: number; running: boolean; activeTaskId: string | null }
  loaded: boolean
  /** Reads the saved record once (browser only). */
  load: () => void
  /** Opens the tour. The welcome question is skipped when `skipWelcome` is set (a replay). */
  start: (skipWelcome?: boolean) => void
  /** Leaves the welcome question for the first guided step. */
  begin: () => void
  next: () => void
  back: () => void
  /** Ends the tour and remembers how it ended. */
  end: (status: Exclude<OnboardingStatus, 'pending'>) => void
}

function save(record: OnboardingRecord) {
  try {
    localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(record))
  } catch {
    // Storage can be unavailable (private mode); the tour then simply starts again next visit.
  }
}

function snapshotBaseline() {
  const root = useStore.getState()
  return { tasks: root.tasks.length, running: root.isRunning, activeTaskId: root.activeTaskId }
}

export const useOnboardingStore = create<OnboardingState>()((set, get) => ({
  record: { ...DEFAULT_ONBOARDING_RECORD },
  running: false,
  phase: 'welcome',
  step: 0,
  visit: 0,
  baseline: { tasks: 0, running: false, activeTaskId: null },
  loaded: false,

  load: () => {
    if (get().loaded || typeof window === 'undefined') return
    let raw: string | null = null
    try {
      raw = localStorage.getItem(ONBOARDING_STORAGE_KEY)
    } catch {
      raw = null
    }
    set({ record: parseOnboardingRecord(raw), loaded: true })
  },

  start: (skipWelcome = false) => {
    get().load()
    set({
      running: true,
      phase: skipWelcome ? 'tour' : 'welcome',
      step: 0,
      visit: get().visit + 1,
      baseline: snapshotBaseline(),
    })
  },

  begin: () =>
    set((s) => ({ phase: 'tour', step: 0, visit: s.visit + 1, baseline: snapshotBaseline() })),

  next: () => {
    const { step } = get()
    if (step >= ONBOARDING_STEP_COUNT - 1) {
      get().end('completed')
      return
    }
    set((s) => ({ step: clampStep(step + 1), visit: s.visit + 1, baseline: snapshotBaseline() }))
  },

  back: () =>
    set((s) => ({
      step: clampStep(s.step - 1),
      visit: s.visit + 1,
      baseline: snapshotBaseline(),
    })),

  end: (status) => {
    const record = { ...get().record, status }
    save(record)
    set({ record, running: false, phase: 'welcome', step: 0 })
  },
}))

function storeSampleIds(ids: string[]) {
  const record = { ...useOnboardingStore.getState().record, sampleTaskIds: ids }
  save(record)
  useOnboardingStore.setState({ record })
}

/** Ids of the example tasks that still exist. */
export function presentSampleTaskIds(): string[] {
  const existing = new Set(useStore.getState().tasks.map((t) => t.id))
  return useOnboardingStore.getState().record.sampleTaskIds.filter((id) => existing.has(id))
}

/** Adds the example tasks (once) or removes the ones the tour added. */
export function applySampleTasks(want: boolean) {
  const present = presentSampleTaskIds()
  if (want && present.length === 0) {
    const before = new Set(useStore.getState().tasks.map((t) => t.id))
    for (const sample of SAMPLE_TASKS) useStore.getState().addTask({ ...sample })
    const added = useStore
      .getState()
      .tasks.filter((t) => !before.has(t.id))
      .map((t) => t.id)
    storeSampleIds(added)
  } else if (!want && present.length > 0) {
    for (const id of present) useStore.getState().deleteTask(id)
    storeSampleIds([])
  }
}
