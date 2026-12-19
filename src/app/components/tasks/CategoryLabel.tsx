import type { TaskCategory } from '../../stores/useStore'
import { CATEGORY_META } from './taskUi'

/** One icon + one colour per category, so categories are told apart at a glance. */
export function CategoryIcon({
  category,
  className = 'h-3.5 w-3.5',
}: {
  category: TaskCategory
  className?: string
}) {
  const { icon: Icon, iconColor } = CATEGORY_META[category]
  return <Icon className={`${className} ${iconColor} shrink-0`} aria-hidden />
}

export function CategoryLabel({ category, label }: { category: TaskCategory; label?: string }) {
  return (
    <span className="flex items-center gap-2">
      <CategoryIcon category={category} />
      <span>{label ?? CATEGORY_META[category].label}</span>
    </span>
  )
}
