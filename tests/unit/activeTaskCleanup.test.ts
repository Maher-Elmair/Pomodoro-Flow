import { describe, it, expect, beforeAll } from 'vitest'
import type { Task } from '@/app/domain/tasks/task.types'

let useStore: typeof import('@/app/stores/useStore').useStore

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

const task = (id: string, status: Task['status']): Task =>
  ({
    id,
    title: id,
    status,
    priority: 'medium',
    estimatedPomodoros: 1,
    completedPomodoros: 0,
    createdAt: new Date().toISOString(),
  }) as Task

describe('active task cleanup', () => {
  it('drops a task from the timer as soon as it is completed by any path', () => {
    useStore.setState({ tasks: [task('a', 'active'), task('b', 'pending')], activeTaskId: 'a' })
    expect(useStore.getState().activeTaskId).toBe('a')
    // e.g. auto-complete after the last pomodoro writes the list directly
    useStore.setState({ tasks: [task('a', 'completed'), task('b', 'pending')] })
    expect(useStore.getState().activeTaskId).toBeNull()
  })

  it('keeps an unfinished task selected', () => {
    useStore.setState({ tasks: [task('a', 'active')], activeTaskId: 'a' })
    useStore.setState({ tasks: [task('a', 'active'), task('c', 'pending')] })
    expect(useStore.getState().activeTaskId).toBe('a')
  })
})
