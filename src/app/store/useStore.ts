// Back-compat facade. The real store lives in `src/app/stores/rootStore.ts`
// and is composed from feature slices; pure logic is in `src/app/domain/*`
// and side-effects in `src/app/services/*`. This file preserves the original
// `useStore` import surface so components need no changes.

export { useRootStore as useStore } from '../stores/rootStore'
export type { RootState as StoreState } from '../stores/rootStore'

export type { Task, TaskPriority, TaskStatus, TaskCategory } from '../domain/tasks/task.types'
export type { TimerMode, Settings, CompletionModal } from '../domain/pomodoro/timer.types'
export type { DailyStats, SessionHistoryItem } from '../domain/stats/stats.types'
export type { NotificationItem } from '../domain/notifications/notification.types'
