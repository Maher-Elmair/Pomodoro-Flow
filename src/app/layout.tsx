import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import '@/styles.css'

// Applies the persisted theme synchronously before first paint so there is no
// light/dark flash on refresh. Reads the zustand persist payload at
// `focusflow-storage` (key must match src/app/stores/rootStore.ts).
const THEME_PREHYDRATE = `
(function(){try{
  var raw=localStorage.getItem('focusflow-storage');
  var theme='dark';
  if(raw){var p=JSON.parse(raw); theme=(p&&p.state&&p.state.settings&&p.state.settings.theme)||'dark';}
  var dark = theme==='dark' || (theme==='system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var c=document.documentElement.classList;
  if(dark) c.add('dark'); else c.remove('dark');
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}catch(e){document.documentElement.classList.add('dark');}})();
`

export const metadata: Metadata = {
  title: 'Pomodoro',
  description: 'Pomodoro & focus dashboard.',
  icons: { icon: [{ url: '/favicon.png', type: 'image/png' }] },
  openGraph: { title: 'Pomodoro', description: 'Pomodoro & focus dashboard.', type: 'website' },
  // The old app pointed to /og-image.png, which never existed in public/. Omitted on purpose.
  twitter: { card: 'summary', title: 'Pomodoro', description: 'Pomodoro & focus dashboard.' },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0a0a0a',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_PREHYDRATE }} />
      </head>
      <body suppressHydrationWarning>{children}</body>
    </html>
  )
}
