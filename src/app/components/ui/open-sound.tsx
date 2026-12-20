'use client'

import * as React from 'react'

import { playAutoSound } from '../../lib/sounds'

/**
 * Render as a child of a dialog or sheet content. Content children only mount while the
 * overlay is open, so this plays once per opening, however it was opened (mouse, keyboard,
 * shortcut or code).
 */
export function OpenSound() {
  React.useEffect(() => {
    playAutoSound('click')
  }, [])
  return null
}
