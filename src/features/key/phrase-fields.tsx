import {useRef, useState, type ClipboardEvent, type KeyboardEvent} from 'react'

import {
  ClipboardPasteIcon,
  EyeIcon,
  EyeOffIcon,
  SparklesIcon,
} from 'lucide-react'

import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Separator} from '@/components/ui/separator'
import {cn} from '@/lib/utils'

import {SEED_PART_COUNT, SEED_PART_LENGTH, splitSeedParts} from './seed-phrase'

/** Hidden like a password, yet not a password field: browsers would offer to save it. */
export const hiddenTextClassName = '[-webkit-text-security:disc]'

type PhraseFieldsProps = {
  parts: string[]
  onChange: (parts: string[]) => void
  /** Opens the generator of a new phrase. */
  onCreate: () => void
  /** The form said the phrase is incomplete: the short parts are marked. */
  invalid: boolean
}

/**
 * The phrase in 8 fields of 8 characters. Typing moves on by itself; a
 * whole phrase pasted anywhere fills all eight from the first.
 */
export function PhraseFields({
  parts,
  onChange,
  onCreate,
  invalid,
}: PhraseFieldsProps) {
  const [visible, setVisible] = useState(false)
  const inputs = useRef<(HTMLInputElement | null)[]>([])

  const focusFirstIncomplete = (filled: string[]) => {
    const next = filled.findIndex(part => part.length < SEED_PART_LENGTH)
    inputs.current[next === -1 ? SEED_PART_COUNT - 1 : next]?.focus()
  }

  // A whole phrase always lands from the first field, a fragment from the current one.
  const fillFrom = (index: number, text: string) => {
    const compact = text.replace(/\s+/g, '')
    const start =
      compact.length >= SEED_PART_COUNT * SEED_PART_LENGTH ? 0 : index
    const pieces = splitSeedParts(compact)
    const filled = parts.map(
      (part, i) => (i >= start && pieces[i - start]) || part,
    )
    onChange(filled)
    focusFirstIncomplete(filled)
  }

  const change = (index: number, value: string) => {
    onChange(parts.map((part, i) => (i === index ? value : part)))
    if (value.length === SEED_PART_LENGTH && index < SEED_PART_COUNT - 1)
      inputs.current[index + 1]?.focus()
  }

  const keyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && parts[index] === '' && index > 0)
      inputs.current[index - 1]?.focus()
  }

  const paste = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault()
    fillFrom(index, event.clipboardData.getData('text'))
  }

  const pasteFromClipboard = async () => {
    let text = ''
    try {
      text = (await navigator.clipboard.readText()).replace(/\s+/g, '')
    } catch {
      // No clipboard permission: put the cursor in place for a manual paste.
    }
    if (!text) {
      inputs.current[0]?.focus()
      return
    }
    const filled = splitSeedParts(text)
    onChange(filled)
    focusFirstIncomplete(filled)
  }

  return (
    <div className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 font-medium">
          Фраза из {SEED_PART_COUNT} частей по {SEED_PART_LENGTH} знаков
        </legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {parts.map((part, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- the 8 fields are positions of the phrase, never reordered
            <div key={index} className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="w-4 shrink-0 text-right text-muted-foreground tabular-nums">
                {index + 1}
              </span>
              <Input
                ref={element => {
                  inputs.current[index] = element
                }}
                value={part}
                onChange={event => change(index, event.target.value)}
                onKeyDown={event => keyDown(index, event)}
                onPaste={event => paste(index, event)}
                aria-label={`Часть ${index + 1}`}
                aria-invalid={
                  (invalid && part.length < SEED_PART_LENGTH) || undefined
                }
                maxLength={SEED_PART_LENGTH}
                autoComplete="off"
                spellCheck={false}
                data-lpignore="true"
                data-form-type="other"
                className={cn(
                  'px-1.5 text-center font-mono',
                  !visible && hiddenTextClassName,
                )}
              />
            </div>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => void pasteFromClipboard()}>
          <ClipboardPasteIcon />
          Вставить из буфера
        </Button>
        <Button
          type="button"
          variant="outline"
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}>
          {visible ? <EyeOffIcon /> : <EyeIcon />}
          {visible ? 'Скрыть фразу' : 'Показать фразу'}
        </Button>
      </div>
      <Separator />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground">Ещё нет фразы?</p>
        <Button type="button" variant="secondary" onClick={onCreate}>
          <SparklesIcon />
          Создать новую фразу
        </Button>
      </div>
    </div>
  )
}
