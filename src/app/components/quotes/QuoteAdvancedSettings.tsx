import { useId, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArrowRight, ChevronDown } from 'lucide-react'
import { toast } from 'sonner'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '../ui/button'
import { Label } from '../ui/label'
import { Switch } from '../ui/switch'
import { QUOTE_CLICK_SOUND } from './quote-config'
import { playUiSound } from '../../lib/sounds'
import { MAX_CUSTOM_QUOTES, useQuotesStore } from '../../stores/useQuotesStore'

type SettingRowProps = {
  id: string
  label: string
  description: string
  checked: boolean
  disabled?: boolean
  onCheckedChange: (checked: boolean) => void
}

function SettingRow({
  id,
  label,
  description,
  checked,
  disabled,
  onCheckedChange,
}: SettingRowProps) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg px-2 py-2.5">
      <div className="min-w-0">
        <Label
          htmlFor={id}
          className={`text-sm font-medium ${disabled ? 'text-muted-foreground' : 'text-foreground'}`}
        >
          {label}
        </Label>
        <p id={`${id}-desc`} className="mt-0.5 text-xs text-muted-foreground">
          {description}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => {
          playUiSound(QUOTE_CLICK_SOUND)
          onCheckedChange(next)
        }}
        aria-describedby={`${id}-desc`}
        className="mt-0.5 shrink-0 cursor-pointer"
      />
    </div>
  )
}

type QuoteAdvancedSettingsProps = {
  // The quote currently shown. This is the one the "Pin" switch pins.
  quoteId: string
  // Closes the dialog and opens the quotes panel
  onOpenManager: () => void
}

export function QuoteAdvancedSettings({ quoteId, onOpenManager }: QuoteAdvancedSettingsProps) {
  const baseId = useId()
  const reduceMotion = useReducedMotion()
  const [open, setOpen] = useState(false)

  const { settings, customCount, updateSettings } = useQuotesStore(
    useShallow((s) => ({
      settings: s.settings,
      customCount: s.customQuotes.length,
      updateSettings: s.updateSettings,
    })),
  )

  const hasCustomQuotes = customCount > 0
  const panelId = `${baseId}-panel`
  const isPinned = settings.pinnedId === quoteId

  return (
    <div className="border-t border-border/70">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          playUiSound(QUOTE_CLICK_SOUND)
          setOpen((o) => !o)
        }}
        className="flex w-full cursor-pointer items-center justify-between px-6 py-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-8"
      >
        Advanced settings
        <motion.span
          animate={{ rotate: open ? 180 : 0 }}
          transition={reduceMotion ? { duration: 0 } : { duration: 0.2 }}
          className="inline-flex"
        >
          <ChevronDown className="h-4 w-4" aria-hidden />
        </motion.span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={panelId}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={
              reduceMotion ? { duration: 0 } : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }
            }
            className="overflow-hidden"
          >
            <div className="px-4 pb-3 sm:px-6">
              <SettingRow
                id={`${baseId}-pin`}
                label="Pin this quote"
                description="Keep it on the card. It won't change until you unpin it."
                checked={isPinned}
                onCheckedChange={(checked) => {
                  updateSettings({ pinnedId: checked ? quoteId : null })
                  toast(checked ? 'Quote pinned' : 'Quote unpinned', { duration: 1200 })
                }}
              />
              <SettingRow
                id={`${baseId}-custom`}
                label="Only my quotes"
                description={
                  hasCustomQuotes
                    ? 'Rotate only through the quotes you added.'
                    : 'Add a custom quote to use this option.'
                }
                checked={settings.onlyCustom}
                disabled={!hasCustomQuotes}
                onCheckedChange={(checked) => updateSettings({ onlyCustom: checked })}
              />
              <SettingRow
                id={`${baseId}-auto-dir`}
                label="Detect direction automatically"
                description="Left-to-right or right-to-left, based on the quote's language."
                checked={settings.autoDirection}
                onCheckedChange={(checked) => updateSettings({ autoDirection: checked })}
              />
              <SettingRow
                id={`${baseId}-rtl`}
                label="Right-to-left"
                description="Force right-to-left text. Turn off automatic detection first."
                checked={settings.rtl}
                disabled={settings.autoDirection}
                onCheckedChange={(checked) => updateSettings({ rtl: checked })}
              />
              <SettingRow
                id={`${baseId}-source`}
                label="Show the source on the card"
                description="Add the source after the author's name."
                checked={settings.showSourceOnCard}
                onCheckedChange={(checked) => updateSettings({ showSourceOnCard: checked })}
              />

              {/* Last row: opens the quotes panel (edit, delete, hide, favorites) */}
              <div className="flex items-center justify-between gap-4 rounded-lg px-2 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">Manage quotes</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {hasCustomQuotes
                      ? `${customCount}/${MAX_CUSTOM_QUOTES} of your own. Edit, delete, hide or save any quote.`
                      : 'Browse, hide or save quotes, and add your own.'}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onOpenManager}
                  className="shrink-0 cursor-pointer gap-1.5"
                >
                  Open
                  <ArrowRight className="h-4 w-4 rtl:rotate-180" aria-hidden />
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
