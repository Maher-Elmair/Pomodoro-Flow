import { describe, it, expect, beforeAll } from 'vitest'

type Store = typeof import('@/app/stores/useStore').useStore
let useStore: Store

beforeAll(async () => {
  const mem = new Map<string, string>()

  const storage: Storage = {
    getItem: (key) => mem.get(key) ?? null,
    setItem: (key, value) => {
      mem.set(key, value)
    },
    removeItem: (key) => {
      mem.delete(key)
    },
    clear: () => {
      mem.clear()
    },
    key: (index) => Array.from(mem.keys())[index] ?? null,
    get length() {
      return mem.size
    },
  }

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: storage,
  })

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      localStorage: storage,
      addEventListener: () => {},
    },
  })

  ;({ useStore } = await import('@/app/stores/useStore'))
})

const expiredPomodoro = (startedAt: string) => ({
  mode: 'pomodoro' as const,
  isRunning: true,
  sessionInProgress: true,
  sessionStartedAt: startedAt,
  endsAt: Date.now() - 1000,
  timeLeft: 1500,
  isMirroring: false,
  sessionHistory: [],
  totalSessions: 0,
  sessionCount: 0,
  dailyHistory: [],
  notifications: [],
  activeTaskId: null,
})

describe('session completion', () => {
  it('records a finished focus session once and moves to the break', async () => {
    const { isTimerExpired } = await import('@/app/lib/timerCompletion')
    useStore.setState(expiredPomodoro('2026-10-29T10:00:00.000Z'))
    expect(isTimerExpired(useStore.getState())).toBe(true)

    useStore.getState().completeSession()
    const s = useStore.getState()
    expect(s.sessionHistory).toHaveLength(1)
    expect(s.totalSessions).toBe(1)
    expect(s.sessionCount).toBe(1)
    expect(s.isRunning).toBe(false) // waits for the user (auto-start is off)
    expect(isTimerExpired(s)).toBe(false)
  })

  it('a second tab / device finishing the SAME session adds nothing', () => {
    useStore.setState(expiredPomodoro('2026-10-29T11:00:00.000Z'))
    useStore.getState().completeSession()
    const afterFirst = useStore.getState()
    const firstId = afterFirst.sessionHistory[0].id

    // The other tab still has the pre-completion state of the same session.
    useStore.setState({
      ...expiredPomodoro('2026-10-29T11:00:00.000Z'),
      sessionHistory: afterFirst.sessionHistory,
      totalSessions: afterFirst.totalSessions,
      sessionCount: afterFirst.sessionCount,
      dailyHistory: afterFirst.dailyHistory,
    })
    useStore.getState().completeSession()
    const s = useStore.getState()
    expect(s.sessionHistory.filter((h) => h.id === firstId)).toHaveLength(1)
    expect(s.totalSessions).toBe(afterFirst.totalSessions)
    expect(s.isRunning).toBe(false)
  })

  it('a mirroring device does not complete on its own', () => {
    useStore.setState({ ...expiredPomodoro('2026-10-29T12:00:00.000Z'), isMirroring: true })
    const before = useStore.getState().sessionHistory.length
    useStore.getState().completeSession()
    expect(useStore.getState().sessionHistory.length).toBe(before)
  })

  it('pause / resume / reset keep time, mode and button state consistent', () => {
    const st = useStore.getState()
    useStore.setState({
      mode: 'pomodoro',
      timeLeft: 1500,
      isRunning: false,
      endsAt: null,
      sessionInProgress: false,
      isMirroring: false,
    })
    st.setIsRunning(true)
    expect(useStore.getState().isRunning).toBe(true)
    expect(useStore.getState().endsAt).toBeGreaterThan(Date.now())
    useStore.getState().setIsRunning(false)
    const paused = useStore.getState()
    expect(paused.isRunning).toBe(false)
    expect(paused.endsAt).toBeNull()
    expect(paused.timeLeft).toBeGreaterThan(1495)
    const rev = paused.timerRev
    useStore.getState().resetTimer()
    expect(useStore.getState().timeLeft).toBe(25 * 60)
    expect(useStore.getState().timerRev).toBeGreaterThan(rev)
    useStore.getState().setMode('shortBreak')
    expect(useStore.getState().mode).toBe('shortBreak')
  })
})
