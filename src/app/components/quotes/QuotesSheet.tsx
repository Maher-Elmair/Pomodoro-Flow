import { useMemo, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Eye, EyeOff, Heart, Pencil, Pin, Plus, Search, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '../ui/sheet'
import { Tip } from '../ui/tip'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'
import { QuoteForm } from './QuoteForm'
import {
  CHIP_NEUTRAL,
  CHIP_PRIMARY,
  ERROR_MESSAGE,
  QUOTE_CLICK_SOUND,
  TAG_LABEL,
} from './quote-config'
import { playUiSound } from '../../lib/sounds'
import { quotes as builtInQuotes } from '../../data/quotes/en'
import type { Quote } from '../../data/quotes/types'
import { MAX_CUSTOM_QUOTES, useQuotesStore, type NewCustomQuote } from '../../stores/useQuotesStore'

type Filter = 'all' | 'mine' | 'builtin' | 'favorites' | 'hidden'

const FILTER_LABEL: Record<Filter, string> = {
  all: 'All',
  mine: 'Mine',
  builtin: 'Built-in',
  favorites: 'Favorites',
  hidden: 'Hidden',
}

const FILTERS: Filter[] = ['all', 'mine', 'builtin', 'favorites', 'hidden']

// How long the "Deleted" toast with the Undo button stays (ms)
const UNDO_TOAST_MS = 6000

type QuotesSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  // Show a quote on the card right away (used after adding one)
  onSelectQuote: (id: string) => void
}

const click = () => playUiSound(QUOTE_CLICK_SOUND)

export function QuotesSheet({ open, onOpenChange, onSelectQuote }: QuotesSheetProps) {
  const reduceMotion = useReducedMotion()
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)

  const {
    customQuotes,
    favoriteIds,
    hiddenIds,
    pinnedId,
    toggleFavorite,
    toggleHidden,
    addCustomQuote,
    updateCustomQuote,
    removeCustomQuote,
    restoreCustomQuote,
    updateSettings,
  } = useQuotesStore(
    useShallow((s) => ({
      customQuotes: s.customQuotes,
      favoriteIds: s.favoriteIds,
      hiddenIds: s.hiddenIds,
      pinnedId: s.settings.pinnedId,
      toggleFavorite: s.toggleFavorite,
      toggleHidden: s.toggleHidden,
      addCustomQuote: s.addCustomQuote,
      updateCustomQuote: s.updateCustomQuote,
      removeCustomQuote: s.removeCustomQuote,
      restoreCustomQuote: s.restoreCustomQuote,
      updateSettings: s.updateSettings,
    })),
  )

  const customIds = useMemo(() => new Set(customQuotes.map((q) => q.id)), [customQuotes])

  // Newest custom quotes first, then the built-in ones
  const all = useMemo<Quote[]>(
    () => [...[...customQuotes].reverse(), ...builtInQuotes],
    [customQuotes],
  )

  const counts: Record<Filter, number> = {
    all: all.length,
    mine: customQuotes.length,
    builtin: builtInQuotes.length,
    favorites: all.filter((q) => favoriteIds.includes(q.id)).length,
    hidden: all.filter((q) => hiddenIds.includes(q.id)).length,
  }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return all.filter((quote) => {
      if (filter === 'mine' && !customIds.has(quote.id)) return false
      if (filter === 'builtin' && customIds.has(quote.id)) return false
      if (filter === 'favorites' && !favoriteIds.includes(quote.id)) return false
      if (filter === 'hidden' && !hiddenIds.includes(quote.id)) return false
      if (!q) return true
      return [quote.text, quote.author, quote.source ?? ''].some((v) => v.toLowerCase().includes(q))
    })
  }, [all, filter, query, customIds, favoriteIds, hiddenIds])

  // Every close (X button, Escape, outside press) plays the click sound
  const handleOpenChange = (next: boolean) => {
    click()
    if (!next) {
      setAdding(false)
      setEditingId(null)
    }
    onOpenChange(next)
  }

  const atLimit = customQuotes.length >= MAX_CUSTOM_QUOTES

  const handleAdd = (input: NewCustomQuote) => {
    const result = addCustomQuote(input)
    if (!result.ok) return result.reason
    // A pin would hide the new quote, so move it to the new one
    if (useQuotesStore.getState().settings.pinnedId) updateSettings({ pinnedId: result.quote.id })
    onSelectQuote(result.quote.id)
    setAdding(false)
    setFilter('all')
    setQuery('')
    toast.success('Quote added', { duration: 1400 })
    return null
  }

  const handleEdit = (id: string, input: NewCustomQuote) => {
    const result = updateCustomQuote(id, input)
    if (!result.ok) return result.reason
    setEditingId(null)
    toast.success('Quote updated', { duration: 1400 })
    return null
  }

  const handleDelete = (id: string) => {
    click()
    const removed = removeCustomQuote(id)
    if (!removed) return
    if (editingId === id) setEditingId(null)
    toast('Quote deleted', {
      duration: UNDO_TOAST_MS,
      action: {
        label: 'Undo',
        onClick: () => {
          click()
          if (!restoreCustomQuote(removed)) toast.error(ERROR_MESSAGE.limit, { duration: 2500 })
        },
      },
    })
  }

  const handleFavorite = (id: string) => {
    click()
    const wasFavorite = favoriteIds.includes(id)
    toggleFavorite(id)
    toast(wasFavorite ? 'Removed from favorites' : 'Saved to favorites', { duration: 1200 })
  }

  const handleHidden = (id: string) => {
    click()
    const wasHidden = hiddenIds.includes(id)
    toggleHidden(id)
    toast(wasHidden ? 'Quote will be shown again' : 'Quote hidden from the card', {
      duration: 1200,
    })
  }

  const handlePin = (id: string) => {
    click()
    const isPinned = pinnedId === id
    updateSettings({ pinnedId: isPinned ? null : id })
    toast(isPinned ? 'Quote unpinned' : 'Quote pinned', { duration: 1200 })
  }

  const emptyMessage = query.trim()
    ? 'No quotes match your search.'
    : filter === 'mine'
      ? 'You have not added any quotes yet.'
      : filter === 'favorites'
        ? 'No favorite quotes yet.'
        : filter === 'hidden'
          ? 'No hidden quotes.'
          : 'No quotes.'

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      {/* The default X from ui/sheet is hidden with CSS; our own X (data-custom-close) replaces it with a tooltip */}
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 p-0 sm:max-w-md [&>button:not([data-custom-close])]:hidden"
      >
        <SheetHeader className="space-y-1 border-b border-border/70 p-5 pe-12">
          <SheetTitle>Quotes</SheetTitle>
          <SheetDescription>
            Add, edit, hide or delete quotes. Built-in quotes can be hidden, saved and pinned.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-3 border-b border-border/70 p-4">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute inset-s-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                type="search"
                dir="auto"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search quotes"
                aria-label="Search quotes"
                className="ps-9"
              />
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                click()
                setEditingId(null)
                setAdding((a) => !a)
              }}
              disabled={atLimit}
              title={atLimit ? ERROR_MESSAGE.limit : undefined}
              aria-expanded={adding}
              className="cursor-pointer gap-1.5"
            >
              <Plus className="h-4 w-4" aria-hidden />
              Add
              <span className="tabular-nums opacity-80">
                {customQuotes.length}/{MAX_CUSTOM_QUOTES}
              </span>
            </Button>
          </div>

          <div role="group" aria-label="Filter quotes" className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => {
                  click()
                  setEditingId(null)
                  setFilter(f)
                }}
                className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  filter === f
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                {FILTER_LABEL[f]}
                <span className="ms-1.5 tabular-nums opacity-70">{counts[f]}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
          <AnimatePresence initial={false}>
            {adding && (
              <motion.div
                key="add-form"
                initial={reduceMotion ? false : { opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2 }}
                className="mb-3 overflow-hidden"
              >
                <div className="rounded-xl border border-primary/30 bg-card p-3 sm:p-4">
                  <QuoteForm
                    variant="inline"
                    submitLabel="Add quote"
                    onCancel={() => setAdding(false)}
                    onSubmit={handleAdd}
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {visible.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">{emptyMessage}</p>
          ) : (
            <ul className="space-y-2">
              <AnimatePresence initial={false}>
                {visible.map((quote) => {
                  const isCustom = customIds.has(quote.id)
                  const isFavorite = favoriteIds.includes(quote.id)
                  const isHidden = hiddenIds.includes(quote.id)
                  const isPinned = pinnedId === quote.id
                  const isEditing = editingId === quote.id

                  return (
                    <motion.li
                      key={quote.id}
                      layout={reduceMotion ? false : 'position'}
                      initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reduceMotion ? undefined : { opacity: 0, x: 12 }}
                      transition={{ duration: 0.18 }}
                      className={`rounded-xl border bg-card p-3 sm:p-4 ${
                        isEditing ? 'border-primary/30' : 'border-border'
                      } ${isHidden && !isEditing ? 'opacity-70' : ''}`}
                    >
                      {isEditing ? (
                        <QuoteForm
                          variant="inline"
                          initial={{ text: quote.text, author: quote.author, source: quote.source }}
                          submitLabel="Save changes"
                          onCancel={() => setEditingId(null)}
                          onSubmit={(input) => handleEdit(quote.id, input)}
                        />
                      ) : (
                        <>
                          <div className="mb-2 flex flex-wrap items-center gap-1.5">
                            {isCustom ? (
                              <span className={CHIP_NEUTRAL}>Custom</span>
                            ) : (
                              quote.tag && (
                                <span className={CHIP_NEUTRAL}>{TAG_LABEL[quote.tag]}</span>
                              )
                            )}
                            {isPinned && (
                              <span className={CHIP_PRIMARY}>
                                <Pin className="size-3" aria-hidden />
                                Pinned
                              </span>
                            )}
                            {isHidden && (
                              <span className={CHIP_NEUTRAL}>
                                <EyeOff className="size-3" aria-hidden />
                                Hidden
                              </span>
                            )}
                          </div>

                          <p
                            dir="auto"
                            className="whitespace-pre-line wrap-break-word text-sm leading-relaxed text-foreground"
                          >
                            {quote.text}
                          </p>

                          {(quote.author || quote.source) && (
                            <p
                              dir="auto"
                              className="mt-2 wrap-break-word text-xs text-muted-foreground"
                            >
                              {[quote.author && `— ${quote.author}`, quote.source]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}

                          <div className="mt-3 flex flex-wrap items-center gap-0.5 border-t border-border/60 pt-2">
                            <RowAction
                              label={isFavorite ? 'Remove from favorites' : 'Save to favorites'}
                              pressed={isFavorite}
                              onClick={() => handleFavorite(quote.id)}
                            >
                              <Heart className={isFavorite ? 'fill-current text-primary' : ''} />
                            </RowAction>
                            <RowAction
                              label={isPinned ? 'Unpin' : 'Pin to the card'}
                              pressed={isPinned}
                              onClick={() => handlePin(quote.id)}
                            >
                              <Pin className={isPinned ? 'fill-current text-primary' : ''} />
                            </RowAction>
                            <RowAction
                              label={isHidden ? 'Show in rotation' : 'Hide from rotation'}
                              pressed={isHidden}
                              onClick={() => handleHidden(quote.id)}
                            >
                              {isHidden ? <EyeOff /> : <Eye />}
                            </RowAction>

                            {isCustom && (
                              <div className="ms-auto flex items-center gap-0.5">
                                <RowAction
                                  label="Edit"
                                  onClick={() => {
                                    click()
                                    setAdding(false)
                                    setEditingId(quote.id)
                                  }}
                                >
                                  <Pencil />
                                </RowAction>
                                <RowAction
                                  label="Delete"
                                  destructive
                                  onClick={() => handleDelete(quote.id)}
                                >
                                  <Trash2 />
                                </RowAction>
                              </div>
                            )}
                          </div>
                        </>
                      )}
                    </motion.li>
                  )
                })}
              </AnimatePresence>
            </ul>
          )}
        </div>

        {/* Custom close button with a tooltip. SheetClose triggers onOpenChange(false),
            so the click sound and state reset from handleOpenChange still run. */}
        <TooltipProvider delayDuration={200}>
          <Tooltip>
            <TooltipTrigger asChild>
              <SheetClose asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  data-custom-close
                  aria-label="Close (Esc)"
                  className="absolute inset-e-4 top-3.5 z-10 size-8 cursor-pointer rounded-full text-muted-foreground"
                >
                  <X className="size-4" aria-hidden />
                </Button>
              </SheetClose>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="flex items-center gap-2">
              <span>Close</span>
              <kbd className="rounded border border-border/60 bg-muted/20 px-1.5 py-0.5 font-mono text-[10px] leading-none">
                Esc
              </kbd>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </SheetContent>
    </Sheet>
  )
}

type RowActionProps = {
  label: string
  onClick: () => void
  pressed?: boolean
  destructive?: boolean
  children: ReactNode
}

// Bigger touch target on phones (40px button, 20px icon), back to 32px / 16px from `sm` up.
// The `!` makes the svg size win over the `[&_svg]:size-4` that the shadcn Button sets.
function RowAction({ label, onClick, pressed, destructive, children }: RowActionProps) {
  return (
    <Tip label={label}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={label}
        aria-pressed={pressed}
        onClick={onClick}
        className={`size-10 shrink-0 cursor-pointer sm:size-8 [&_svg]:size-5! sm:[&_svg]:size-4! ${
          destructive
            ? 'text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
            : 'text-muted-foreground hover:text-foreground'
        }`}
      >
        {children}
      </Button>
    </Tip>
  )
}
