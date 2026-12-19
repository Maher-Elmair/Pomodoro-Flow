import { useEffect, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion, type Variants } from 'motion/react'
import {
  BookOpen,
  Check,
  Copy,
  Heart,
  Pin,
  Plus,
  Quote as QuoteIcon,
  RefreshCw,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'
import { QuoteForm } from './QuoteForm'
import { QuoteAdvancedSettings } from './QuoteAdvancedSettings'
import {
  CHIP_NEUTRAL,
  CHIP_PRIMARY,
  ERROR_MESSAGE,
  QUOTE_CLICK_SOUND,
  TAG_LABEL,
} from './quote-config'
import { playUiSound } from '../../lib/sounds'
import type { Quote } from '../../data/quotes/types'
import {
  MAX_CUSTOM_QUOTES,
  resolveDirection,
  useQuotesStore,
  type NewCustomQuote,
} from '../../stores/useQuotesStore'
import { quoteMarks, resolveTextDir } from './quote-utils'

// How long the copy button shows the check icon (ms)
const COPIED_RESET_MS = 1500

// Staggered entrance, same pattern as the 404 page
const container: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07, delayChildren: 0.05 } },
}

const item: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.3, ease: 'easeOut' } },
}

// Dotted texture behind the top of the dialog, faded out towards the bottom
const DOTS_STYLE = {
  backgroundImage: 'radial-gradient(currentColor 1px, transparent 1px)',
  backgroundSize: '18px 18px',
  maskImage: 'linear-gradient(to bottom, black, transparent 70%)',
  WebkitMaskImage: 'linear-gradient(to bottom, black, transparent 70%)',
} as const

const MARK_CLASS = 'select-none font-serif text-primary'
const MARK_STYLE = { fontSize: '2em', lineHeight: 0, verticalAlign: '-0.5em' } as const

// Footer buttons: full width cells of a 2x2 grid on small screens, natural width from sm up.
const FOOTER_BTN_CLASS = 'min-w-0 cursor-pointer gap-2 max-sm:h-9 max-sm:w-full'

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return ''
  const first = parts[0][0]
  const last = parts.length > 1 ? parts[parts.length - 1][0] : ''
  return (first + last).toUpperCase()
}

type QuoteDialogProps = {
  quote: Quote
  open: boolean
  onOpenChange: (open: boolean) => void
  // False when the quote is pinned or there is nothing else to show
  canChangeQuote: boolean
  onNewQuote: () => void
  // Make a specific quote the one shown (used after adding a custom quote)
  onSelectQuote: (id: string) => void
  // Close this dialog and open the quotes panel
  onOpenManager: () => void
}

export function QuoteDialog({
  quote,
  open,
  onOpenChange,
  canChangeQuote,
  onNewQuote,
  onSelectQuote,
  onOpenManager,
}: QuoteDialogProps) {
  const reduceMotion = useReducedMotion()
  const [view, setView] = useState<'quote' | 'add'>('quote')
  const [copied, setCopied] = useState(false)
  const [spins, setSpins] = useState(0)

  const isFavorite = useQuotesStore((s) => s.favoriteIds.includes(quote.id))
  const isCustom = useQuotesStore((s) => s.customQuotes.some((q) => q.id === quote.id))
  const isPinned = useQuotesStore((s) => s.settings.pinnedId === quote.id)
  const dirSetting = useQuotesStore((s) => resolveDirection(s.settings))
  const atLimit = useQuotesStore((s) => s.customQuotes.length >= MAX_CUSTOM_QUOTES)
  const dir = resolveTextDir(dirSetting, quote.text)
  const marks = quoteMarks(dir)
  const toggleFavorite = useQuotesStore((s) => s.toggleFavorite)
  const addCustomQuote = useQuotesStore((s) => s.addCustomQuote)
  const updateSettings = useQuotesStore((s) => s.updateSettings)

  useEffect(() => {
    if (!copied) return
    const id = setTimeout(() => setCopied(false), COPIED_RESET_MS)
    return () => clearTimeout(id)
  }, [copied])

  const click = () => playUiSound(QUOTE_CLICK_SOUND)

  // Every close (X button, Escape, outside press) plays the click sound
  const handleOpenChange = (next: boolean) => {
    click()
    if (!next) setView('quote')
    onOpenChange(next)
  }

  const copy = async () => {
    click()
    const attribution = quote.author ? ` — ${quote.author}` : ''
    try {
      await navigator.clipboard.writeText(`“${quote.text}”${attribution}`)
      setCopied(true)
      toast.success('Copied', { duration: 1200 })
    } catch {
      toast.error('Couldn’t copy the quote', { duration: 2000 })
    }
  }

  const onToggleFavorite = () => {
    click()
    toggleFavorite(quote.id)
    // isFavorite is the value before the toggle
    if (isFavorite) {
      toast('Removed from favorites', { duration: 1400 })
    } else {
      toast.success('Saved to favorites', { duration: 1400 })
    }
  }

  const newQuote = () => {
    click()
    setSpins((n) => n + 1)
    onNewQuote()
  }

  const handleAdd = (input: NewCustomQuote) => {
    const result = addCustomQuote(input)
    if (!result.ok) return result.reason
    // If a quote is pinned, move the pin to the new one so it is the one shown
    if (useQuotesStore.getState().settings.pinnedId) {
      updateSettings({ pinnedId: result.quote.id })
    }
    onSelectQuote(result.quote.id)
    setView('quote')
    toast.success('Quote added', { duration: 1400 })
    return null
  }

  const openManager = () => {
    click()
    setView('quote')
    onOpenManager()
  }

  const viewTransition = {
    initial: reduceMotion ? false : ({ opacity: 0, y: 8 } as const),
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: -8 },
    transition: { duration: 0.18 },
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* The default X from ui/dialog is hidden with CSS; our own X (data-custom-close) replaces it with a tooltip */}
      <DialogContent className="flex max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden rounded-2xl border-border bg-card p-0 shadow-2xl sm:max-h-[calc(100dvh-2rem)] sm:max-w-2xl sm:rounded-3xl [&>button:not([data-custom-close])]:hidden">
        <DialogHeader className="sr-only">
          <DialogTitle>{view === 'add' ? 'Add your own quote' : 'Daily motivation'}</DialogTitle>
          <DialogDescription>
            {view === 'add'
              ? 'Write a custom quote with an optional author and source.'
              : 'Full quote with favorite, copy and display settings.'}
          </DialogDescription>
        </DialogHeader>

        {/* Background: dotted texture + soft glow */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-72 overflow-hidden"
        >
          <div className="absolute inset-0 text-foreground/[0.07]" style={DOTS_STYLE} />
          <div className="absolute inset-x-0 top-0 flex justify-center">
            <motion.div
              className="-mt-28 size-80 rounded-full bg-primary/15 blur-3xl"
              animate={
                reduceMotion ? undefined : { opacity: [0.5, 1, 0.5], scale: [0.95, 1.05, 0.95] }
              }
              transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
            />
          </div>
        </div>

        <div className="relative min-h-0 flex-1 overflow-y-auto">
          <AnimatePresence mode="wait" initial={false}>
            {view === 'quote' ? (
              <motion.div key="quote" {...viewTransition}>
                <motion.div
                  variants={container}
                  initial={reduceMotion ? false : 'hidden'}
                  animate="show"
                >
                  {/* Header bar: same icon + title as the card, framed like the footer */}
                  <motion.div
                    variants={item}
                    className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border/70 bg-muted/30 px-4 py-2.5 pe-12 sm:px-8 sm:py-3 sm:pe-16"
                  >
                    <QuoteIcon className="size-4 shrink-0 text-primary" aria-hidden />
                    <h2 className="min-w-0 truncate text-[0.9375rem] font-semibold text-foreground">
                      Daily Motivation
                    </h2>
                    <div className="ms-auto flex flex-wrap items-center gap-1.5">
                      {isCustom && <span className={CHIP_NEUTRAL}>Custom</span>}
                      {!isCustom && quote.tag && (
                        <span className={CHIP_NEUTRAL}>{TAG_LABEL[quote.tag]}</span>
                      )}
                      {isPinned && (
                        <span className={CHIP_PRIMARY}>
                          <Pin className="size-3" aria-hidden />
                          Pinned
                        </span>
                      )}
                    </div>
                  </motion.div>

                  <div className="px-4 pb-6 pt-6 sm:px-10 sm:pb-8 sm:pt-8">
                    <motion.figure variants={item} dir={dir} className="min-w-0">
                      <motion.div
                        key={quote.id}
                        initial={reduceMotion ? false : { opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ duration: 0.2 }}
                      >
                        {/* The marks are inline with the text: the opening one sits before the first word and
                            the closing one right after the last word, so they never drift away from it.
                            line-height 0 keeps them from changing the line height, and the negative
                            vertical-align lowers them to the top of the letters (tune -0.55em if needed). */}
                        <blockquote>
                          <p
                            className="whitespace-pre-line wrap-anywhere text-balance font-medium tracking-tight text-foreground [--fs:1.0625rem] min-[360px]:[--fs:1.25rem] sm:[--fs:1.5rem]"
                            style={{ fontSize: 'var(--fs)', lineHeight: 1.4 }}
                          >
                            <span aria-hidden className={MARK_CLASS} style={MARK_STYLE}>
                              {marks.open}
                            </span>
                            <span className="me-1.5" />
                            {quote.text}
                            <span className="ms-1" />
                            <span aria-hidden className={MARK_CLASS} style={MARK_STYLE}>
                              {marks.close}
                            </span>
                          </p>
                        </blockquote>

                        {(quote.author || quote.source) && (
                          <figcaption className="mt-4 flex items-center gap-2.5 sm:gap-3">
                            {quote.author && (
                              <span
                                aria-hidden
                                className="grid size-8 shrink-0 place-items-center rounded-full bg-linear-to-br from-primary/25 to-primary/5 text-xs font-semibold text-primary ring-1 ring-primary/25 sm:size-9"
                              >
                                {initials(quote.author)}
                              </span>
                            )}
                            <div className="min-w-0">
                              {quote.author && (
                                <p className="wrap-anywhere text-sm font-semibold text-foreground sm:text-base">
                                  {quote.author}
                                </p>
                              )}
                              {quote.source && (
                                <p className="mt-0.5 flex items-start gap-1.5 text-xs text-muted-foreground sm:text-sm">
                                  <BookOpen
                                    className="mt-0.5 size-3.5 shrink-0 sm:mt-1"
                                    aria-hidden
                                  />
                                  <span className="min-w-0 wrap-anywhere">{quote.source}</span>
                                </p>
                              )}
                            </div>
                          </figcaption>
                        )}
                      </motion.div>
                    </motion.figure>
                  </div>

                  {/* Footer: 2x2 grid of equal buttons on small screens; one wrapping row from sm up.
                      The two groups use `contents` on small screens so all four buttons share one grid. */}
                  <motion.div
                    variants={item}
                    className="grid grid-cols-2 gap-2 border-t border-border/70 bg-muted/30 px-3 py-3 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:px-8 sm:py-3.5"
                  >
                    <div className="contents sm:flex sm:items-center sm:gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={!canChangeQuote}
                        onClick={newQuote}
                        title={canChangeQuote ? undefined : 'Unpin the quote to change it'}
                        className={FOOTER_BTN_CLASS}
                      >
                        <motion.span
                          animate={{ rotate: spins * 180 }}
                          transition={
                            reduceMotion
                              ? { duration: 0 }
                              : { type: 'spring', stiffness: 260, damping: 18 }
                          }
                          className="inline-flex shrink-0"
                        >
                          <RefreshCw className="h-4 w-4" aria-hidden />
                        </motion.span>
                        <span className="min-w-0 truncate">New quote</span>
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={atLimit}
                        title={atLimit ? ERROR_MESSAGE.limit : undefined}
                        onClick={() => {
                          click()
                          setView('add')
                        }}
                        className={FOOTER_BTN_CLASS}
                      >
                        <Plus className="h-4 w-4 shrink-0" aria-hidden />
                        <span className="min-w-0 truncate">Add custom</span>
                      </Button>
                    </div>

                    <div className="contents sm:flex sm:items-center sm:gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-pressed={isFavorite}
                        onClick={onToggleFavorite}
                        className={FOOTER_BTN_CLASS}
                      >
                        <motion.span
                          key={isFavorite ? 'saved' : 'unsaved'}
                          initial={reduceMotion || !isFavorite ? false : { scale: 0.4 }}
                          animate={{ scale: 1 }}
                          transition={{ type: 'spring', stiffness: 500, damping: 12 }}
                          className="inline-flex shrink-0"
                        >
                          <Heart
                            className={`h-4 w-4 ${isFavorite ? 'fill-current text-primary' : ''}`}
                            aria-hidden
                          />
                        </motion.span>
                        <span className="min-w-0 truncate">{isFavorite ? 'Saved' : 'Save'}</span>
                      </Button>

                      <Button type="button" size="sm" onClick={copy} className={FOOTER_BTN_CLASS}>
                        <AnimatePresence mode="wait" initial={false}>
                          <motion.span
                            key={copied ? 'check' : 'copy'}
                            initial={{ scale: 0.6, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0.6, opacity: 0 }}
                            transition={{ duration: 0.12 }}
                            className="inline-flex shrink-0"
                          >
                            {copied ? (
                              <Check className="h-4 w-4" aria-hidden />
                            ) : (
                              <Copy className="h-4 w-4" aria-hidden />
                            )}
                          </motion.span>
                        </AnimatePresence>
                        <span className="min-w-0 truncate">{copied ? 'Copied' : 'Copy'}</span>
                      </Button>
                    </div>
                  </motion.div>

                  <motion.div variants={item}>
                    <QuoteAdvancedSettings quoteId={quote.id} onOpenManager={openManager} />
                  </motion.div>
                </motion.div>
              </motion.div>
            ) : (
              <motion.div key="add" {...viewTransition}>
                <QuoteForm
                  variant="dialog"
                  submitLabel="Add quote"
                  onCancel={() => setView('quote')}
                  onSubmit={handleAdd}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Custom close button with a tooltip. It sits above the scroll area (z-10) so it stays
            visible while the content scrolls. DialogClose triggers onOpenChange(false), so the
            click sound from handleOpenChange still plays. */}
        <TooltipProvider delayDuration={200}>
          <Tooltip>
            <TooltipTrigger asChild>
              <DialogClose asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  data-custom-close
                  aria-label="Close (Esc)"
                  className="absolute inset-e-3 top-2 z-10 size-8 cursor-pointer rounded-full text-muted-foreground sm:top-2.5"
                >
                  <X className="size-4" aria-hidden />
                </Button>
              </DialogClose>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="flex items-center gap-2">
              <span>Close</span>
              <kbd className="rounded border border-border/60 bg-muted/20 px-1.5 py-0.5 font-mono text-[10px] leading-none">
                Esc
              </kbd>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </DialogContent>
    </Dialog>
  )
}
