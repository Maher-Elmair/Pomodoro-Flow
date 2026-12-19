'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import App from '@/app/App'
import ParticlesBackground from '@/app/components/ParticlesBackground'

// Server snapshot = false, client snapshot = true: the server and the first hydration pass
// render a lightweight placeholder, then the app mounts. The app depends on browser-only
// state (localStorage), so it cannot be rendered on the server. Same effect as the old
// `useState(false)` + `useEffect` gate, but lint-clean and hydration-safe.
const subscribe = () => () => {}

// Fade-out time of the loading screen (ms). Keep in sync with `duration-200` below.
// It starts the moment the app is ready: nothing is waited for.
const LEAVE_MS = 200

// ═════════════════════════════════════════════════════════════════════════════
// Loading screen — same ring language as the timer / not-found / error pages
// (60 ticks, track, arc with a head dot, soft glow, particles).
//
// Indeterminate on purpose: no percentage, no time estimate, no extra copy.
// Plain CSS only (no JS animation lib) so it is visible in the server HTML, before any
// JavaScript has loaded. The arc turns as a plain HTML element (compositor-driven), NOT as an
// SVG <g>: SVG transforms run on the main thread and would freeze while the app renders.
// ═════════════════════════════════════════════════════════════════════════════

const RADIUS = 108
const CENTER = 128 // the SVG viewBox is 256 x 256

// The turning comet is an HTML element sized to the ring: its outer edge is RADIUS + half the
// stroke (110.5 of 128 in the 256 viewBox) and its thickness is the 5px stroke.
const COMET_INSET = ((128 - (RADIUS + 2.5)) / 256) * 100 // %
const COMET_THICKNESS = (5 / (RADIUS + 2.5)) * 100 // % of the comet's radius
const RING_MASK = `radial-gradient(farthest-side, transparent calc(100% - ${COMET_THICKNESS}%), #000 calc(100% - ${COMET_THICKNESS}%))`
const HEAD_TOP = ((128 - RADIUS) / 256) * 100 // % : centre line of the ring
const HEAD_SIZE = (14 / 256) * 100 // % : same 7px radius dot as the other pages

const alpha = (color: string, percent: number) =>
  `color-mix(in oklab, ${color} ${percent}%, transparent)`

const COLOR = 'var(--color-primary)'

// Seconds for one full turn of the comet.
const LOOP_S = 1.8

// Fading tail that ends in the full colour at the head (top of the element, turning clockwise)
const COMET_GRADIENT = `conic-gradient(from 0deg, transparent 0%, transparent 38%, ${alpha(COLOR, 30)} 70%, ${COLOR} 100%)`

// Rounded so the server and the browser print identical numbers (no hydration mismatch).
const round = (n: number) => Math.round(n * 1000) / 1000

// Ticks as plain HTML elements.
// Same geometry as the SVG ticks on the other pages, as percentages of the 256 viewBox.
const TICKS = Array.from({ length: 60 }, (_, i) => {
  const major = i % 5 === 0
  const r2 = RADIUS + (major ? 17 : 13)
  const length = r2 - (RADIUS + 9)
  return {
    i,
    major,
    angle: i * 6,
    top: round(((128 - r2) / 256) * 100),
    height: round((length / 256) * 100),
    width: round(((major ? 1.6 : 1) / 256) * 100),
  }
})

function LoadingScreen({ leaving }: { leaving: boolean }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-hidden={leaving || undefined}
      className={`fixed inset-0 z-9999 isolate overflow-hidden overscroll-none bg-background text-foreground will-change-[opacity] transform-gpu transition-opacity duration-200 ease-out motion-reduce:duration-75 ${
        leaving ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <ParticlesBackground />

      {/* Soft ambient glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: `radial-gradient(55% 45% at 50% 50%, ${alpha(COLOR, 15)} 0%, transparent 70%)`,
        }}
      />

      {/* Soft vignette */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-50"
        style={{
          background: 'radial-gradient(circle at 50% 50%, transparent 40%, rgba(0,0,0,0.5) 100%)',
        }}
      />

      <div className="relative z-10 flex h-full w-full items-center justify-center p-4">
        <div
          className="@container relative aspect-square select-none"
          style={{ width: 'min(72vmin, 300px)' }}
        >
          {/* Ticks */}
          {TICKS.map((t) => (
            <span
              key={t.i}
              aria-hidden
              className={`absolute inset-0 ${t.major ? '' : '@max-[15rem]:hidden'}`}
              style={{ transform: `rotate(${t.angle}deg)` }}
            >
              <span
                className={`absolute left-1/2 -translate-x-1/2 rounded-full ${
                  t.major ? 'bg-muted-foreground/50' : 'bg-muted-foreground/20'
                }`}
                style={{ top: `${t.top}%`, height: `${t.height}%`, width: `${t.width}%` }}
              />
            </span>
          ))}

          {/* Track */}
          <svg viewBox="0 0 256 256" className="absolute inset-0 size-full" aria-hidden="true">
            <circle
              cx={CENTER}
              cy={CENTER}
              r={RADIUS}
              fill="none"
              stroke="currentColor"
              strokeWidth="5"
              className="text-secondary"
            />
          </svg>

          {/* Turning comet: gradient tail + glow + head dot, all one compositor-driven layer */}
          <div
            aria-hidden
            className="absolute inset-0 will-change-transform motion-safe:animate-spin"
            style={{ animationDuration: `${LOOP_S}s` }}
          >
            <span
              className="absolute rounded-full opacity-60 blur-[6px]"
              style={{
                inset: `${COMET_INSET}%`,
                background: COMET_GRADIENT,
                WebkitMask: RING_MASK,
                mask: RING_MASK,
              }}
            />
            <span
              className="absolute rounded-full"
              style={{
                inset: `${COMET_INSET}%`,
                background: COMET_GRADIENT,
                WebkitMask: RING_MASK,
                mask: RING_MASK,
              }}
            />
            <span
              className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-[2.5px] border-background"
              style={{
                left: '50%',
                top: `${HEAD_TOP}%`,
                width: `${HEAD_SIZE}%`,
                height: `${HEAD_SIZE}%`,
                background: COLOR,
                boxShadow: `0 0 14px ${alpha(COLOR, 70)}`,
              }}
            />
          </div>

          {/* Inner glow: subtle, static */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-[13%] rounded-full opacity-20 blur-3xl"
            style={{ background: COLOR }}
          />

          {/* Center label. The dots are positioned after the word, so "Loading" stays centred
              and everything sits on one line. */}
          <div className="absolute inset-0 flex items-center justify-center">
            <p className="relative font-mono text-[clamp(0.6rem,5.2cqw,0.85rem)] font-medium uppercase leading-none tracking-[0.3em] text-muted-foreground">
              Loading
              <span
                aria-hidden
                className="absolute left-full top-0 ml-[0.15em] flex leading-none tracking-normal"
              >
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="motion-safe:animate-pulse"
                    style={{ animationDelay: `${i * 0.25}s`, animationDuration: '1.2s' }}
                  >
                    .
                  </span>
                ))}
              </span>
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function DashboardClient() {
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  )

  const [gone, setGone] = useState(false)

  // The loader starts fading in the same commit that mounts the app (no waiting), then is
  // removed from the DOM once the short fade is over.
  useEffect(() => {
    if (!mounted) return

    const id = setTimeout(() => setGone(true), LEAVE_MS)

    return () => clearTimeout(id)
  }, [mounted])

  return (
    <>
      {!gone && <LoadingScreen leaving={mounted} />}
      {mounted && <App />}
    </>
  )
}
