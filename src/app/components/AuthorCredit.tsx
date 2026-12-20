import { useEffect, useId, useRef, useState } from 'react'
import { Facebook, Github, Linkedin, Mail, Twitter } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { playUiSound } from '../lib/sounds'

// Sound played when a social link is clicked (must exist in lib/sounds).
const SOCIAL_CLICK_SOUND = 'click'

const SOCIALS = [
  { icon: Github, href: 'https://github.com/Maher-Elmair', label: 'GitHub' },
  { icon: Linkedin, href: 'https://www.linkedin.com/in/maher-elmair/', label: 'LinkedIn' },
  { icon: Twitter, href: 'https://x.com/Maher_Elmair', label: 'X' },
  { icon: Facebook, href: 'https://www.facebook.com/Maher.Elmair/', label: 'Facebook' },
  { icon: Mail, href: 'mailto:maher.elmair.dev@gmail.com', label: 'Email' },
] as const

export function AuthorCredit() {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const lastInput = useRef<'mouse' | 'other'>('other')
  const popoverId = useId()

  // Close on outside press or Escape (touch and keyboard users)
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div
      ref={rootRef}
      className="relative mx-auto w-fit pt-1"
      // Hover only for a real mouse. Touch uses the click toggle below.
      onPointerEnter={(e) => e.pointerType === 'mouse' && setOpen(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setOpen(false)}
    >
      {/* One flex row with a shared baseline and the same line height for both parts,
          so "Crafted by" and the name always sit on the same line. */}
      <p className="inline-flex items-baseline gap-1 text-xs leading-5 text-muted-foreground">
        <span>Crafted by</span>
        <button
          type="button"
          aria-expanded={open}
          aria-haspopup="true"
          aria-controls={popoverId}
          onPointerDown={(e) => {
            lastInput.current = e.pointerType === 'mouse' ? 'mouse' : 'other'
          }}
          onKeyDown={() => {
            lastInput.current = 'other'
          }}
          // With a mouse the hover already opened it, so a click keeps it open.
          onClick={() => setOpen((o) => (lastInput.current === 'mouse' ? true : !o))}
          className="cursor-pointer rounded-sm p-0 text-xs font-semibold leading-5 text-primary underline decoration-primary/30 decoration-dotted underline-offset-4 transition-colors hover:text-primary/80 hover:decoration-primary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Maher Elmair
        </button>
      </p>

      <AnimatePresence>
        {open && (
          // pb-2 (padding, not margin) keeps the hover area continuous
          // between the name and the icons, so the popover never closes mid-way.
          <motion.div
            id={popoverId}
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-x-0 bottom-full z-20 flex justify-center pb-2"
          >
            <div
              role="group"
              aria-label="Social links"
              className="flex items-center gap-1 rounded-full border border-border bg-card/95 px-2 py-1.5 shadow-lg backdrop-blur-md"
            >
              {SOCIALS.map(({ icon: Icon, href, label }, i) => {
                const external = href.startsWith('http')
                return (
                  <Tooltip key={label}>
                    <TooltipTrigger asChild>
                      <motion.a
                        href={href}
                        aria-label={label}
                        target={external ? '_blank' : undefined}
                        rel={external ? 'noopener noreferrer' : undefined}
                        onClick={() => playUiSound(SOCIAL_CLICK_SOUND)}
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: i * 0.035 }}
                        whileHover={{ scale: 1.15 }}
                        whileTap={{ scale: 0.92 }}
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary focus-visible:bg-primary/10 focus-visible:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-primary/25"
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden />
                      </motion.a>
                    </TooltipTrigger>
                    <TooltipContent>{label}</TooltipContent>
                  </Tooltip>
                )
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
