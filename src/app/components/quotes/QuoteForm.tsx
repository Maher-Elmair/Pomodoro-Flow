import { useId, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowLeft, Check, Plus } from 'lucide-react'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Textarea } from '../ui/textarea'
import { playUiSound } from '../../lib/sounds'
import { ERROR_MESSAGE, QUOTE_CLICK_SOUND } from './quote-config'
import {
  MAX_AUTHOR_LENGTH,
  MAX_QUOTE_LENGTH,
  MAX_SOURCE_LENGTH,
  type NewCustomQuote,
  type QuoteErrorReason,
} from '../../stores/useQuotesStore'

type QuoteFormProps = {
  // 'dialog': full layout with title, back arrow and footer bar (used inside the big dialog)
  // 'inline': compact fields + buttons (used inside the quotes panel, for adding and editing)
  variant: 'dialog' | 'inline'
  // Fill the form when editing
  initial?: NewCustomQuote
  submitLabel: string
  onCancel: () => void
  // Return an error reason to keep the form open and show the message (duplicate, limit...)
  onSubmit: (input: NewCustomQuote) => QuoteErrorReason | null
}

export function QuoteForm({ variant, initial, submitLabel, onCancel, onSubmit }: QuoteFormProps) {
  const id = useId()
  const [text, setText] = useState(initial?.text ?? '')
  const [author, setAuthor] = useState(initial?.author ?? '')
  const [source, setSource] = useState(initial?.source ?? '')
  const [error, setError] = useState<string | null>(null)

  const isDialog = variant === 'dialog'
  const textId = `${id}-text`
  const errorId = `${id}-error`
  const SubmitIcon = initial ? Check : Plus

  // When editing, saving is disabled until something actually changed
  const dirty =
    !initial ||
    text.trim() !== initial.text.trim() ||
    author.trim() !== (initial.author ?? '').trim() ||
    source.trim() !== (initial.source ?? '').trim()

  const submit = () => {
    if (!dirty) return
    if (!text.trim()) {
      setError(ERROR_MESSAGE.empty)
      return
    }
    const reason = onSubmit({ text, author, source })
    if (reason) {
      setError(ERROR_MESSAGE[reason])
      return
    }
    playUiSound(QUOTE_CLICK_SOUND)
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    submit()
  }

  // Ctrl/Cmd + Enter submits from the text area (Enter alone adds a new line)
  const handleTextKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      submit()
    }
  }

  const cancel = () => {
    playUiSound(QUOTE_CLICK_SOUND)
    onCancel()
  }

  const fields = (
    <>
      <div className="space-y-2">
        <div className="flex items-baseline justify-between">
          <Label htmlFor={textId}>Quote</Label>
          <span className="text-xs tabular-nums text-muted-foreground">
            {text.length}/{MAX_QUOTE_LENGTH}
          </span>
        </div>
        <Textarea
          id={textId}
          autoFocus
          rows={isDialog ? 4 : 3}
          dir="auto"
          maxLength={MAX_QUOTE_LENGTH}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            if (error) setError(null)
          }}
          onKeyDown={handleTextKeyDown}
          placeholder="Write something that keeps you going"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="resize-none"
        />
        {error && (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>

      <div className={isDialog ? 'grid gap-5 sm:grid-cols-2' : 'grid gap-4'}>
        <div className="space-y-2">
          <Label htmlFor={`${id}-author`}>Author</Label>
          <Input
            id={`${id}-author`}
            dir="auto"
            maxLength={MAX_AUTHOR_LENGTH}
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            placeholder="Benjamin Franklin"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-source`}>Line under the author</Label>
          <Input
            id={`${id}-source`}
            dir="auto"
            maxLength={MAX_SOURCE_LENGTH}
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="Poor Richard's Almanack"
          />
        </div>
      </div>
    </>
  )

  if (!isDialog) {
    return (
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {fields}
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={cancel}
            className="cursor-pointer"
          >
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!dirty} className="cursor-pointer gap-2">
            <SubmitIcon className="h-4 w-4" aria-hidden />
            {submitLabel}
          </Button>
        </div>
      </form>
    )
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="space-y-5 px-6 pb-6 pt-6 sm:px-8 sm:pt-7">
        {/* pe-8 keeps clear of the built-in close button */}
        <div className="flex items-center gap-2 pe-8">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Back to the quote"
            onClick={cancel}
            className="-ms-2 h-8 w-8 cursor-pointer text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden />
          </Button>
          <h2 className="text-base font-semibold text-foreground">Add your own quote</h2>
        </div>

        {fields}

        <p className="text-xs text-muted-foreground">
          The author and the line under it are optional. Your quote becomes the one shown on the
          card.
        </p>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border/70 bg-muted/30 px-6 py-3 sm:px-8">
        <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:inline-flex">
          <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
            Ctrl
          </kbd>
          +
          <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
            Enter
          </kbd>
          to add
        </span>

        <div className="ms-auto flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={cancel}
            className="cursor-pointer"
          >
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!dirty} className="cursor-pointer gap-2">
            <SubmitIcon className="h-4 w-4" aria-hidden />
            {submitLabel}
          </Button>
        </div>
      </div>
    </form>
  )
}
