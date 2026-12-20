import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  Heart,
  Maximize2,
  MousePointerClick,
  Pin,
  Quote as QuoteIcon,
  RefreshCw,
} from 'lucide-react'
import { motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react'
import { useShallow } from 'zustand/react/shallow'
import { Button } from './ui/button'
import { Tooltip, TooltipContent, TooltipTrigger, useTooltipsEnabled } from './ui/tooltip'
import { AuthorCredit } from './AuthorCredit'
import { QuoteDialog } from './quotes/QuoteDialog'
import { QuoteText } from './quotes/QuoteText'
import { QuotesSheet } from './quotes/QuotesSheet'
import { QUOTE_CLICK_SOUND } from './quotes/quote-config'
import { playUiSound } from '../lib/sounds'
import { quotes } from '../data/quotes/en'
import type { Quote } from '../data/quotes/types'
import { resolveTextDir } from './quotes/quote-utils'
import { resolveDirection, useQuotesStore } from '../stores/useQuotesStore'
import { dayKey, quoteOfTheDay } from '../domain/quotes/quotes.rules'

// Max lines of the quote text in the card. Longer text ends with "…".
const MAX_TEXT_LINES = 2

// Max lines of the author line.
const MAX_AUTHOR_LINES = 1

// Quote text and author font size (rem) and line height.
// These are used to reserve the card height, so keep them in sync with the styles below.
const TEXT_SIZE_REM = 0.875
const TEXT_LINE_HEIGHT = 1.625
const AUTHOR_SIZE_REM = 0.75
const AUTHOR_LINE_HEIGHT = 1.5

// Space (rem) before the author line, so it lines up with the text and not with the opening mark.
// About the width of the opening quotation mark plus the gap next to it.
const AUTHOR_INDENT_REM = 1.5

// Delay (ms) before the panel opens after the dialog closes, so the two never fight over focus.
const PANEL_OPEN_DELAY_MS = 180

// Cursor-following tooltip: wait (ms) before it appears, distance (px) from the pointer,
// and the minimum distance (px) it keeps from the screen edges.
const TIP_SHOW_DELAY_MS = 250
const TIP_CURSOR_OFFSET = 16
const TIP_EDGE_MARGIN = 8

// Max lines of the author and of the source inside the cursor-following tooltip.
// One line each; longer text ends with "…".
const TIP_MAX_AUTHOR_LINES = 1
const TIP_MAX_SOURCE_LINES = 1

// Gap between the text and the author (rem) and the roomy card padding (rem).
// The padding itself is responsive (see the card's classes); the height always reserves the roomy one.
const AUTHOR_GAP_REM = 0.5
const CARD_PADDING_REM = 1

// Header icon buttons. Very narrow card: they fill their own row (flex-1, 32px tall).
// From 15rem up: compact 28px squares (32px on touch screens).
const ICON_BTN_CLASS =
  'h-8 flex-1 cursor-pointer text-muted-foreground hover:text-foreground @[15rem]:size-7 @[15rem]:flex-none @[15rem]:pointer-coarse:size-8'

// The quote card: double-click (or Enter) opens the dialog.
// On hover (devices with a real pointer) the border takes the primary color and the card lifts a little.
// Reduced-motion users get the border change only, with no movement.
const CARD_CLASS =
  'flex min-w-0 cursor-pointer touch-manipulation flex-col justify-center rounded-xl border border-border bg-card p-3 transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:hover:translate-y-0 @[18rem]:p-4'

// ──────────────────────────────────────────────────────────────

const lineClamp = (lines: number): CSSProperties => ({
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: lines,
  overflow: 'hidden',
})

// The card always reserves the height of the maximum content (text lines + author),
// and the content is centered inside it. So a one-line quote stays tight with its
// author, and the card height (and the credit below it) never changes.
const TEXT_BLOCK_REM = MAX_TEXT_LINES * TEXT_LINE_HEIGHT * TEXT_SIZE_REM
const AUTHOR_BLOCK_REM = MAX_AUTHOR_LINES * AUTHOR_LINE_HEIGHT * AUTHOR_SIZE_REM

const CARD_STYLE: CSSProperties = {
  minHeight: `calc(${2 * CARD_PADDING_REM + TEXT_BLOCK_REM + AUTHOR_GAP_REM + AUTHOR_BLOCK_REM}rem + 2px)`,
}

const AUTHOR_STYLE: CSSProperties = {
  marginTop: `${AUTHOR_GAP_REM}rem`,
  paddingInlineStart: `${AUTHOR_INDENT_REM}rem`,
  fontSize: `${AUTHOR_SIZE_REM}rem`,
  lineHeight: AUTHOR_LINE_HEIGHT,
  ...lineClamp(MAX_AUTHOR_LINES),
}

// "— Author" and, if enabled, "· Source" on a single line
function cardAttribution(quote: Quote, showSource: boolean) {
  return [quote.author && `— ${quote.author}`, showSource && quote.source]
    .filter(Boolean)
    .join(' · ')
}

// Random quote that is different from the current one (when possible)
function pickRandom(pool: Quote[], excludeId?: string): Quote | undefined {
  const candidates = pool.length > 1 ? pool.filter((q) => q.id !== excludeId) : pool
  return candidates[Math.floor(Math.random() * candidates.length)]
}

export function MotivationWidget() {
  const { favoriteIds, hiddenIds, customQuotes, settings, updateSettings } = useQuotesStore(
    useShallow((s) => ({
      favoriteIds: s.favoriteIds,
      hiddenIds: s.hiddenIds,
      customQuotes: s.customQuotes,
      settings: s.settings,
      updateSettings: s.updateSettings,
    })),
  )

  const allQuotes = useMemo<Quote[]>(() => [...quotes, ...customQuotes], [customQuotes])

  // "Only my quotes" limits rotation to custom quotes (ignored while there are none).
  // Hidden quotes are removed from rotation; if that would leave nothing, show everything.
  const basePool = useMemo<Quote[]>(() => {
    const source = settings.onlyCustom && customQuotes.length > 0 ? customQuotes : allQuotes
    const visible = source.filter((q) => !hiddenIds.includes(q.id))
    return visible.length > 0 ? visible : source
  }, [settings.onlyCustom, customQuotes, allQuotes, hiddenIds])

  // The shown quote and the favorites filter are part of the synced quote settings, so
  // every device of the account shows the same card. A pick lasts for the day it was
  // made; after that (or with no pick) everyone falls back to the same quote of the day.
  const [today, setToday] = useState(dayKey)
  const currentId = settings.currentDay === today ? settings.currentId : null
  const favoritesOnly = settings.favoritesOnly
  // Roll over to the next day's quote at midnight, and when the tab comes back after
  // a long time (timers are throttled in background tabs)
  useEffect(() => {
    const sync = () => setToday(dayKey())
    const now = new Date()
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime()
    const timer = setTimeout(sync, nextMidnight - now.getTime() + 1000)
    document.addEventListener('visibilitychange', sync)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [today])

  const [dialogOpen, setDialogOpen] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const openTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // Cursor-following tooltip. The position lives in motion values (no re-render on every move)
  // and a light spring smooths the movement.
  const reduceMotion = useReducedMotion()
  const tooltipsEnabled = useTooltipsEnabled()
  const [tipOpen, setTipOpen] = useState(false)
  const tipRef = useRef<HTMLDivElement>(null)
  const tipTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const tipX = useMotionValue(0)
  const tipY = useMotionValue(0)
  const springX = useSpring(tipX, { stiffness: 600, damping: 40, mass: 0.4 })
  const springY = useSpring(tipY, { stiffness: 600, damping: 40, mass: 0.4 })

  // Never leave a delayed timer pending after unmount
  useEffect(
    () => () => {
      clearTimeout(openTimer.current)
      clearTimeout(tipTimer.current)
    },
    [],
  )

  const favoritePool = useMemo(
    () => basePool.filter((q) => favoriteIds.includes(q.id)),
    [basePool, favoriteIds],
  )

  // If the last favorite is removed, fall back to all quotes automatically
  const onlyFavorites = favoritesOnly && favoritePool.length > 0
  const pool = onlyFavorites ? favoritePool : basePool

  // A pinned quote always wins over rotation
  const pinned = settings.pinnedId ? allQuotes.find((q) => q.id === settings.pinnedId) : undefined
  const quote = pinned ?? pool.find((q) => q.id === currentId) ?? quoteOfTheDay(pool)

  if (!quote) return null

  const canChangeQuote = !pinned && pool.length > 1
  const dir = resolveTextDir(resolveDirection(settings), quote.text)
  const attribution = cardAttribution(quote, settings.showSourceOnCard)

  const pickNext = () => {
    const next = pickRandom(pool, quote.id)
    if (next) updateSettings({ currentId: next.id, currentDay: today })
  }

  const selectQuote = (id: string) => {
    updateSettings({ favoritesOnly: false, currentId: id, currentDay: today })
  }

  const refresh = () => {
    playUiSound(QUOTE_CLICK_SOUND)
    pickNext()
  }

  const toggleFavoritesOnly = () => {
    playUiSound(QUOTE_CLICK_SOUND)
    const next = !onlyFavorites
    const pick = next ? pickRandom(favoritePool, quote.id) : undefined
    updateSettings({
      favoritesOnly: next,
      ...(pick ? { currentId: pick.id, currentDay: today } : {}),
    })
  }

  // From "Manage quotes" in the dialog: close the dialog, then open the panel
  const openManager = () => {
    setDialogOpen(false)
    clearTimeout(openTimer.current)
    openTimer.current = setTimeout(() => setSheetOpen(true), PANEL_OPEN_DELAY_MS)
  }

  const openDialog = () => {
    playUiSound(QUOTE_CLICK_SOUND)
    setDialogOpen(true)
  }

  const hideTip = () => {
    clearTimeout(tipTimer.current)
    setTipOpen(false)
  }

  // Put the tip next to the pointer; flip it to the other side near the screen edges
  const placeTip = (clientX: number, clientY: number) => {
    const w = tipRef.current?.offsetWidth ?? 0
    const h = tipRef.current?.offsetHeight ?? 0
    let x = clientX + TIP_CURSOR_OFFSET
    let y = clientY + TIP_CURSOR_OFFSET
    if (x + w + TIP_EDGE_MARGIN > window.innerWidth) x = clientX - TIP_CURSOR_OFFSET - w
    if (y + h + TIP_EDGE_MARGIN > window.innerHeight) y = clientY - TIP_CURSOR_OFFSET - h
    tipX.set(Math.max(TIP_EDGE_MARGIN, x))
    tipY.set(Math.max(TIP_EDGE_MARGIN, y))
  }

  // Start at the pointer instead of sliding in from the old position
  const jumpTip = () => {
    springX.jump(tipX.get())
    springY.jump(tipY.get())
  }

  const handleCardPointerEnter = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return
    placeTip(e.clientX, e.clientY)
    jumpTip()
    clearTimeout(tipTimer.current)
    tipTimer.current = setTimeout(() => setTipOpen(true), TIP_SHOW_DELAY_MS)
  }

  const handleCardPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') placeTip(e.clientX, e.clientY)
  }

  // Keyboard focus has no pointer, so the tip goes under the card
  const handleCardFocus = (e: ReactFocusEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || !e.currentTarget.matches(':focus-visible')) return
    const rect = e.currentTarget.getBoundingClientRect()
    placeTip(rect.left + rect.width / 2, rect.bottom - TIP_CURSOR_OFFSET)
    jumpTip()
    setTipOpen(true)
  }

  // Double-click on the card: open the dialog (and drop the word the browser selected)
  const openDialogFromCard = () => {
    window.getSelection()?.removeAllRanges()
    hideTip()
    openDialog()
  }

  return (
    // @container: padding and header follow the card's own width, not the viewport.
    <div className="@container flex min-w-0 flex-1 flex-col gap-3">
      {/* Very narrow card: title row on top, buttons on their own row below.
          From 15rem up: one row, title left / buttons right. */}
      <div className="flex flex-col gap-2 @[15rem]:flex-row @[15rem]:items-center @[15rem]:justify-between">
        <div className="flex min-w-0 items-center gap-2">
          <QuoteIcon className="size-4 shrink-0 text-primary" aria-hidden />
          <h3 className="min-w-0 truncate text-[0.9375rem] font-semibold text-foreground">
            Daily Motivation
          </h3>
          {pinned && (
            <Pin className="size-3 shrink-0 text-primary" role="img" aria-label="Pinned quote" />
          )}
        </div>

        <div className="flex w-full items-center gap-1 @[15rem]:w-auto @[15rem]:shrink-0 @[15rem]:gap-0.5">
          {favoritePool.length > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={onlyFavorites ? 'Show all quotes' : 'Show favorite quotes only'}
                  aria-pressed={onlyFavorites}
                  onClick={toggleFavoritesOnly}
                  className={ICON_BTN_CLASS}
                >
                  <Heart
                    className={`size-3.5 ${onlyFavorites ? 'fill-current text-primary' : ''}`}
                    aria-hidden
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {onlyFavorites ? 'Show all quotes' : 'Favorites only'}
              </TooltipContent>
            </Tooltip>
          )}

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Expand quote"
                onClick={openDialog}
                className={ICON_BTN_CLASS}
              >
                <Maximize2 className="size-3.5" aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Expand</TooltipContent>
          </Tooltip>

          {canChangeQuote && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Show a new quote"
                  onClick={refresh}
                  className={ICON_BTN_CLASS}
                >
                  <RefreshCw className="size-3.5" aria-hidden />
                </Button>
              </TooltipTrigger>
              <TooltipContent>New quote</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      <div
        aria-live="polite"
        style={CARD_STYLE}
        tabIndex={0}
        onPointerEnter={handleCardPointerEnter}
        onPointerMove={handleCardPointerMove}
        onPointerLeave={hideTip}
        onPointerDown={hideTip}
        onFocus={handleCardFocus}
        onBlur={hideTip}
        onDoubleClick={openDialogFromCard}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target === e.currentTarget) openDialogFromCard()
        }}
        className={CARD_CLASS}
      >
        <motion.figure
          key={quote.id}
          dir={dir}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="min-w-0 wrap-anywhere"
        >
          <QuoteText
            text={quote.text}
            dir={dir}
            lines={MAX_TEXT_LINES}
            sizeRem={TEXT_SIZE_REM}
            lineHeight={TEXT_LINE_HEIGHT}
          />
          {attribution && (
            <figcaption className="text-muted-foreground" style={AUTHOR_STYLE}>
              {attribution}
            </figcaption>
          )}
        </motion.figure>
      </div>

      {/* Follows the pointer. It is always mounted (so its size can be measured for the edge
          flip) and only fades in and out. Full author and source first, then the hint.
          Author and source are limited to a few lines (ending with "…") and long words wrap,
          so the tip never grows past its max width. */}
      {createPortal(
        <motion.div
          ref={tipRef}
          aria-hidden
          initial={false}
          animate={{
            opacity: tipOpen && !dialogOpen && tooltipsEnabled ? 1 : 0,
            scale: tipOpen && !dialogOpen && tooltipsEnabled ? 1 : 0.96,
          }}
          transition={{ duration: reduceMotion ? 0 : 0.12 }}
          style={{ x: reduceMotion ? tipX : springX, y: reduceMotion ? tipY : springY }}
          className="pointer-events-none fixed left-0 top-0 z-9999 max-w-64 overflow-hidden rounded-lg border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md"
        >
          {(quote.author || quote.source) && (
            <div dir="auto" className="min-w-0 space-y-0.5 wrap-anywhere">
              {quote.author && (
                <p
                  className="text-xs font-semibold leading-snug"
                  style={lineClamp(TIP_MAX_AUTHOR_LINES)}
                >
                  {quote.author}
                </p>
              )}
              {quote.source && (
                <p
                  className="text-[0.6875rem] leading-snug text-muted-foreground"
                  style={lineClamp(TIP_MAX_SOURCE_LINES)}
                >
                  {quote.source}
                </p>
              )}
            </div>
          )}
          <p
            className={`flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground ${
              quote.author || quote.source ? 'mt-1.5 border-t border-border pt-1.5' : ''
            }`}
          >
            <MousePointerClick className="size-3 shrink-0" aria-hidden />
            Double-click to expand
          </p>
        </motion.div>,
        document.body,
      )}

      {/* mt-auto pins the credit to the bottom of the card */}
      <div className="mt-auto min-w-0">
        <AuthorCredit />
      </div>

      <QuoteDialog
        quote={quote}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        canChangeQuote={canChangeQuote}
        onNewQuote={pickNext}
        onSelectQuote={selectQuote}
        onOpenManager={openManager}
      />

      <QuotesSheet open={sheetOpen} onOpenChange={setSheetOpen} onSelectQuote={selectQuote} />
    </div>
  )
}
