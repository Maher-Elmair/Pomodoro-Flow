import type { CSSProperties } from 'react'
import { quoteMarks, resolveTextDir } from './quote-utils'

type QuoteTextProps = {
  text: string
  // Text direction setting. 'auto' is resolved from the quote itself.
  dir: 'auto' | 'ltr' | 'rtl'
  // Max visible lines. Longer text ends with "…".
  lines: number
  // Font size (rem) and unitless line height of the text
  sizeRem: number
  lineHeight: number
}

// The quote with orange quotation marks around it.
//
// The text is only as wide as it needs to be, so the closing mark stays next to it
// instead of drifting to the card edge on short quotes.
// The marks live OUTSIDE the clamped paragraph, so the closing mark is never cut off by the
// "…". The opening mark sits next to the first line, the closing mark next to the last one.
// They follow the text direction automatically (flex row + logical layout), so right-to-left
// quotes get them on the correct sides.
export function QuoteText({ text, dir, lines, sizeRem, lineHeight }: QuoteTextProps) {
  const textDir = resolveTextDir(dir, text)
  const marks = quoteMarks(textDir)

  // Marks are twice the text size, but their box has the same height as one text line,
  // so they never make the card taller.
  const markStyle: CSSProperties = {
    fontSize: `${sizeRem * 2}rem`,
    lineHeight: `${sizeRem * lineHeight}rem`,
  }

  const textStyle: CSSProperties = {
    fontSize: `${sizeRem}rem`,
    lineHeight,
    display: '-webkit-box',
    WebkitBoxOrient: 'vertical',
    WebkitLineClamp: lines,
    overflow: 'hidden',
  }

  return (
    <blockquote dir={textDir} className="flex items-stretch gap-2">
      <span
        aria-hidden
        className="select-none self-start font-serif text-primary"
        style={markStyle}
      >
        {marks.open}
      </span>
      {/* pre-line keeps the line breaks of multi-line quotes, break-words stops long words overflowing */}
      <p className="min-w-0 whitespace-pre-line wrap-break-word text-foreground" style={textStyle}>
        {text}
      </p>
      <span aria-hidden className="select-none self-end font-serif text-primary" style={markStyle}>
        {marks.close}
      </span>
    </blockquote>
  )
}
