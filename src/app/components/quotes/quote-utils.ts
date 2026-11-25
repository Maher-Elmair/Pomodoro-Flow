import { SWAP_MARKS_IN_RTL } from './quote-config'

// Hebrew, Arabic, Syriac, Thaana, N'Ko and the Arabic presentation forms
const RTL_LETTER = /[֐-ࣿיִ-﷿ﹰ-﻿]/

// Same rule the browser uses for dir="auto": the first letter decides.
// We need the real direction in JS to pick the right quotation marks.
export function resolveTextDir(dir: 'auto' | 'ltr' | 'rtl', text: string): 'ltr' | 'rtl' {
  if (dir !== 'auto') return dir
  const firstLetter = text.match(/\p{L}/u)?.[0]
  return firstLetter && RTL_LETTER.test(firstLetter) ? 'rtl' : 'ltr'
}

// "open" is the mark before the quote, "close" the one after it
export function quoteMarks(dir: 'ltr' | 'rtl') {
  return dir === 'rtl' && SWAP_MARKS_IN_RTL
    ? { open: '”', close: '“' }
    : { open: '“', close: '”' }
}