import { useState, type CSSProperties } from 'react'

// Seed for the particle layout. Same seed = same layout on server and client
// (required so SSR pages like not-found don't cause hydration mismatches).
// Change the number to get a different arrangement.
const SEED = 404

// Number of particles on screen.
// Fewer (10-15) = calm and sparse | medium (25-30) | more (40+) = busy, may hurt performance.
// Recommended maximum: 50.
const PARTICLE_COUNT = 28

// Particle size in px (picked randomly between min and max).
// Smaller (1-2) = fine dust | medium (2-3) | larger (4-6) = visible bubbles.
const SIZE_MIN = 2
const SIZE_MAX = 4

// Time a particle takes to travel from its start to the end of its path (seconds).
// Larger value = slower movement.
// Faster (10-20) = noticeable motion | medium (30-60) = calm | slower (90+) = almost static.
const MOVE_TIME_MIN = 20
const MOVE_TIME_MAX = 40

// Distance a particle travels (in vmin = percentage of the smaller viewport side).
// Shorter (3-8) = barely drifts in place | medium (10-28) | longer (40+) = crosses the screen.
// Combined with MOVE_TIME: effective speed = distance / time.
const MOVE_DISTANCE_MIN = 10
const MOVE_DISTANCE_MAX = 28

// Duration of one full fade cycle (appear, then disappear) in seconds.
// Shorter (3-6) = fast flicker (can be distracting) | medium (8-18) | longer (25+) = very slow change.
const FADE_TIME_MIN = 5
const FADE_TIME_MAX = 15

// Peak opacity of a particle when fully visible (0 to 1).
// 0.1 = barely visible | 0.25-0.3 = soft | 0.6+ = strong.
const OPACITY_LIGHT = 0.25 // light theme (keep it subtler)
const OPACITY_DARK = 0.3 // dark theme

// Glow around each particle in px. 0 = no glow.
// 4-8 = subtle halo | 12+ = strong glow (star-like).
const GLOW = 2

// ──────────────────────────────────────────────────────────────

// Small deterministic random generator (same output on server and client)
function mulberry32(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0

    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Round to 2 decimals so tiny float differences between engines can't cause mismatches
const r2 = (n: number) => Math.round(n * 100) / 100

function createParticles() {
  const random = mulberry32(SEED)
  const rand = (min: number, max: number) => min + random() * (max - min)

  return Array.from({ length: PARTICLE_COUNT }, () => {
    const angle = random() * Math.PI * 2
    const dist = rand(MOVE_DISTANCE_MIN, MOVE_DISTANCE_MAX)
    const fade = rand(FADE_TIME_MIN, FADE_TIME_MAX)
    return {
      left: r2(random() * 100),
      top: r2(random() * 100),
      size: r2(rand(SIZE_MIN, SIZE_MAX)),
      dx: r2(Math.cos(angle) * dist),
      dy: r2(Math.sin(angle) * dist),
      move: r2(rand(MOVE_TIME_MIN, MOVE_TIME_MAX)),
      fade: r2(fade),
      moveDelay: r2(-random() * MOVE_TIME_MAX),
      fadeDelay: r2(-random() * fade),
    }
  })
}

export default function ParticlesBackground() {
  const [dots] = useState(createParticles)

  return (
    <div
      aria-hidden
      className="ambient pointer-events-none fixed inset-0 -z-10 overflow-hidden"
      style={
        {
          '--peak-light': OPACITY_LIGHT,
          '--peak-dark': OPACITY_DARK,
        } as CSSProperties
      }
    >
      {dots.map((d, i) => (
        <span
          key={i}
          // Browser extensions such as Dark Reader rewrite inline styles before React hydrates.
          // The layout itself is deterministic, so a style mismatch here is harmless.
          suppressHydrationWarning
          className="particle absolute rounded-full bg-current text-primary"
          style={
            {
              left: `${d.left}%`,
              top: `${d.top}%`,
              width: d.size,
              height: d.size,
              boxShadow: GLOW > 0 ? `0 0 ${GLOW}px currentColor` : undefined,
              animationDuration: `${d.move}s, ${d.fade}s`,
              animationDelay: `${d.moveDelay}s, ${d.fadeDelay}s`,
              '--dx': `${d.dx}vmin`,
              '--dy': `${d.dy}vmin`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  )
}
