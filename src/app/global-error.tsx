'use client'

export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body
        style={{ background: '#0a0a0a', color: '#fafafa', fontFamily: 'system-ui, sans-serif' }}
      >
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div style={{ textAlign: 'center' }}>
            <h1 style={{ fontSize: 20, fontWeight: 600 }}>This page didn&apos;t load</h1>
            <p style={{ marginTop: 8, fontSize: 14, opacity: 0.7 }}>
              Something went wrong on our end. You can try refreshing or head back home.
            </p>
            <button
              onClick={() => reset()}
              style={{ marginTop: 24, padding: '8px 16px', borderRadius: 6 }}
            >
              Try again
            </button>
          </div>
        </div>
      </body>
    </html>
  )
}
