type Listener = () => void

const listeners = new Set<Listener>()

export function emitTimerTick(): void {
  listeners.forEach((l) => l())
}

export function subscribeTimerTicks(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Web Worker ticker (avoids background-tab throttling) with setInterval fallback. */
export function startTimerTicker(onTick: () => void): () => void {
  let interval: ReturnType<typeof setInterval> | null = null
  let worker: Worker | null = null

  const tick = () => {
    onTick()
    emitTimerTick()
  }

  try {
    if (typeof Worker !== 'undefined') {
      const blob = new Blob(
        [
          `let i;onmessage=function(e){if(e.data==='start'){clearInterval(i);i=setInterval(function(){postMessage('t')},250)}else{clearInterval(i)}};`,
        ],
        { type: 'application/javascript' },
      )
      const url = URL.createObjectURL(blob)
      worker = new Worker(url)
      URL.revokeObjectURL(url)
      worker.onmessage = () => tick()
      worker.postMessage('start')
    } else {
      interval = setInterval(tick, 250)
    }
  } catch {
    interval = setInterval(tick, 250)
  }

  const onVis = () => tick()
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('focus', onVis)
  }

  tick()

  return () => {
    worker?.terminate()
    if (interval) clearInterval(interval)
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('focus', onVis)
    }
  }
}
