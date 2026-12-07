import {useRef, useState, type PointerEvent} from 'react'

import {
  CheckIcon,
  CopyIcon,
  KeyRoundIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from 'lucide-react'
import {toast} from 'sonner'

import {Alert, AlertDescription, AlertTitle} from '@/components/ui/alert'
import {Button} from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {Progress} from '@/components/ui/progress'
import {Spinner} from '@/components/ui/spinner'

import {
  ENTROPY_POINTS_TARGET,
  generateSeedPhrase,
  isFarEnough,
  type EntropyPoint,
} from './seed-phrase'

const CANVAS_HEIGHT = 160

type NewPhraseDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The key is being made from the phrase. */
  deriving: boolean
  onUse: (phrase: string) => void
}

/** A new phrase from the person's pointer moves over a canvas. */
export function NewPhraseDialog({
  open,
  onOpenChange,
  deriving,
  onUse,
}: NewPhraseDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-xl">
        {/* Content unmounts when closed: each opening starts a new phrase. */}
        <PhraseGenerator deriving={deriving} onUse={onUse} />
      </DialogContent>
    </Dialog>
  )
}

function PhraseGenerator({
  deriving,
  onUse,
}: Pick<NewPhraseDialogProps, 'deriving' | 'onUse'>) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const points = useRef<EntropyPoint[]>([])
  const [collected, setCollected] = useState(0)
  const [phrase, setPhrase] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const context = () => {
    const element = canvas.current
    if (!element) return null
    const ratio = window.devicePixelRatio || 1
    const width = Math.round(element.clientWidth * ratio)
    if (element.width !== width) {
      element.width = width
      element.height = Math.round(CANVAS_HEIGHT * ratio)
      element.getContext('2d')?.scale(ratio, ratio)
    }
    return element.getContext('2d')
  }

  const addPoint = (event: PointerEvent<HTMLCanvasElement>) => {
    if (phrase !== null || points.current.length >= ENTROPY_POINTS_TARGET)
      return
    const rect = event.currentTarget.getBoundingClientRect()
    const point = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      t: performance.now(),
    }
    if (!isFarEnough(points.current.at(-1), point)) return
    points.current.push(point)

    const progress = Math.min(1, points.current.length / ENTROPY_POINTS_TARGET)
    const ctx = context()
    if (ctx) {
      ctx.beginPath()
      ctx.arc(point.x, point.y, 3, 0, Math.PI * 2)
      // The canvas's own text colour: the theme's primary.
      ctx.fillStyle = getComputedStyle(event.currentTarget).color
      ctx.globalAlpha = 0.35 + progress * 0.6
      ctx.fill()
    }
    setCollected(points.current.length)

    if (points.current.length === ENTROPY_POINTS_TARGET) {
      const collectedPoints = points.current
      void generateSeedPhrase(collectedPoints).then(generated => {
        // «Создать другую» while generating starts over: drop the old phrase.
        if (points.current === collectedPoints) setPhrase(generated)
      })
    }
  }

  const startOver = () => {
    points.current = []
    setCollected(0)
    setPhrase(null)
    setCopied(false)
    const element = canvas.current
    element?.getContext('2d')?.clearRect(0, 0, element.width, element.height)
  }

  const copy = async () => {
    if (!phrase) return
    try {
      await navigator.clipboard.writeText(phrase)
    } catch {
      // The browser refused access to the clipboard.
      toast.error('Не удалось скопировать', {
        description: 'Перепишите фразу вручную.',
      })
      return
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const percent = Math.round(
    Math.min(1, collected / ENTROPY_POINTS_TARGET) * 100,
  )

  return (
    <>
      <DialogHeader className="pr-10">
        <DialogTitle className="text-lg">Новая фраза</DialogTitle>
        <DialogDescription>
          Водите мышью или пальцем по серому полю: из этих движений получается
          случайная фраза.
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-3">
        <canvas
          ref={canvas}
          onPointerMove={addPoint}
          aria-label="Поле для движений мышью или пальцем"
          className="block w-full cursor-crosshair touch-none rounded-lg border bg-muted text-primary"
          style={{height: CANVAS_HEIGHT}}
        />
        <div className="flex items-center gap-3">
          <Progress value={percent} aria-label="Собрано движений" />
          <span className="w-12 shrink-0 text-right tabular-nums">
            {percent}%
          </span>
        </div>
      </div>

      {phrase && (
        <div className="flex flex-col gap-4">
          <Alert>
            <TriangleAlertIcon />
            <AlertTitle>Запишите фразу на бумаге</AlertTitle>
            <AlertDescription>
              Она нигде не сохраняется, и восстановить её нельзя.
            </AlertDescription>
          </Alert>
          <ol
            aria-label="Новая фраза, 8 частей"
            className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {phrase.split(' ').map((part, index) => (
              <li
                key={part + String(index)}
                className="flex items-center gap-2 rounded-md border bg-muted/50 px-2 py-1.5">
                <span className="w-4 shrink-0 text-right text-muted-foreground tabular-nums">
                  {index + 1}
                </span>
                <span className="font-mono tracking-wide select-all">
                  {part}
                </span>
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void copy()}>
              {copied ? <CheckIcon /> : <CopyIcon />}
              {copied ? 'Скопировано' : 'Скопировать'}
            </Button>
            <Button variant="outline" onClick={startOver}>
              <RefreshCwIcon />
              Создать другую
            </Button>
          </div>
        </div>
      )}

      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline">Отмена</Button>
        </DialogClose>
        <Button
          disabled={phrase === null || deriving}
          onClick={() => {
            if (phrase) onUse(phrase)
          }}>
          {deriving ? <Spinner /> : <KeyRoundIcon />}
          {deriving ? 'Готовим ключ…' : 'Использовать эту фразу'}
        </Button>
      </DialogFooter>
    </>
  )
}
