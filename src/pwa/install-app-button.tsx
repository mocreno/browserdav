import {MonitorDownIcon, ShareIcon, SquarePlusIcon} from 'lucide-react'

import {Button} from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {PRODUCT_NAME} from '@/product'

import {useInstallOffer} from './install-offer'

/**
 * «Установить приложение», while this tab can install the app: the
 * browser's own dialog, or on iPhone and iPad the steps to add it.
 */
export function InstallAppButton() {
  const offer = useInstallOffer()
  if (!offer) return null
  if (offer.kind === 'dialog')
    return (
      <Button variant="outline" onClick={offer.install}>
        <MonitorDownIcon />
        Установить приложение
      </Button>
    )
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">
          <MonitorDownIcon />
          Установить приложение
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader className="pr-10">
          <DialogTitle className="text-lg">
            Установка на iPhone или iPad
          </DialogTitle>
          <DialogDescription>
            {PRODUCT_NAME} появится на экране «Домой» со своим значком.
          </DialogDescription>
        </DialogHeader>
        <ol className="flex list-decimal flex-col gap-3 pl-6">
          <li>
            Нажмите «Поделиться»{' '}
            <ShareIcon className="inline size-4 align-[-0.125em]" /> — квадрат
            со стрелкой вверх. Если его не видно, сначала нажмите «…».
          </li>
          <li>
            Выберите «На экран „Домой“»{' '}
            <SquarePlusIcon className="inline size-4 align-[-0.125em]" />.
          </li>
          <li>Нажмите «Добавить».</li>
        </ol>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Понятно</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
