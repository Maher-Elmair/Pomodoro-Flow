import { Toaster as Sonner, ToasterProps } from 'sonner'
import { useStore } from '../../stores/useStore'

const Toaster = ({ ...props }: ToasterProps) => {
  // The app owns the theme (settings.theme); there is no next-themes provider.
  const theme = useStore((s) => s.settings.theme)

  return (
    <Sonner
      theme={theme as ToasterProps['theme']}
      className="toaster group"
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
