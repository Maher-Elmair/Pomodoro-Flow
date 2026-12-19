import { memo, useCallback, useMemo } from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { restrictToVerticalAxis, restrictToParentElement } from '@dnd-kit/modifiers'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { Archive, CheckCircle2 } from 'lucide-react'
import { motion } from 'motion/react'
import { ScrollArea } from '../ui/scroll-area'
import { playUiSound } from '../../lib/sounds'
import { TaskItem } from './TaskItem'
import type { Task } from '../../stores/useStore'
import type { FilterType } from './taskUi'

interface TaskListProps {
  tasks: Task[]
  filter: FilterType
  activeTaskId: string | null
  canReorder: boolean
  onSetActive: (id: string) => void
  onToggleComplete: (task: Task) => void
  onDelete: (id: string) => void
  onEdit: (task: Task) => void
  onArchive: (id: string) => void
  onRestore: (id: string) => void
  onMove: (fromId: string, overId: string) => void
  onCommitReorder: () => void
}

function TaskListImpl({
  tasks,
  filter,
  activeTaskId,
  canReorder,
  onSetActive,
  onToggleComplete,
  onDelete,
  onEdit,
  onArchive,
  onRestore,
  onMove,
  onCommitReorder,
}: TaskListProps) {
  // Pointer covers mouse + pen, Touch covers phones/tablets (long-press to
  // start so vertical scrolling still works), Keyboard covers accessibility.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const ids = useMemo(() => tasks.map((t) => t.id), [tasks])

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event
      if (!over || active.id === over.id) return
      playUiSound('tabSwitch')
      onMove(String(active.id), String(over.id))
      onCommitReorder()
    },
    [onMove, onCommitReorder],
  )

  return (
    <ScrollArea className="flex-1 min-h-0">
      <div className="space-y-1.5 pr-4 pb-3 pt-1">
        {tasks.length === 0 ? (
          <motion.div
            key="empty"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="flex flex-col items-center gap-2 py-8 text-center"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-secondary">
              {filter === 'archived' ? (
                <Archive className="h-5 w-5 text-muted-foreground" />
              ) : (
                <CheckCircle2 className="h-5 w-5 text-muted-foreground" />
              )}
            </div>
            <p className="text-muted-foreground" style={{ fontSize: '0.875rem' }}>
              {filter === 'archived'
                ? 'No archived tasks'
                : filter === 'done'
                  ? 'No completed tasks yet'
                  : 'No tasks — add one above'}
            </p>
            {(filter === 'active' || filter === 'all') && (
              <p className="text-muted-foreground" style={{ fontSize: '0.75rem' }}>
                Create your first task to start focusing
              </p>
            )}
          </motion.div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis, restrictToParentElement]}
            onDragEnd={handleDragEnd}
          >
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
              <div className="space-y-1.5">
                {tasks.map((task) => (
                  <TaskItem
                    key={task.id}
                    task={task}
                    isActive={task.id === activeTaskId}
                    isDraggable={canReorder}
                    onSetActive={onSetActive}
                    onToggleComplete={onToggleComplete}
                    onDelete={onDelete}
                    onEdit={onEdit}
                    onArchive={onArchive}
                    onRestore={onRestore}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>
    </ScrollArea>
  )
}

export const TaskList = memo(TaskListImpl)
