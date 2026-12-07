import {GlobeIcon, RefreshCwIcon, WifiOffIcon} from 'lucide-react'

import {Alert, AlertDescription, AlertTitle} from '@/components/ui/alert'
import {Button} from '@/components/ui/button'
import {isChromium} from '@/lib/device'

import {useOffline} from './offline'
import {applyNewVersion, useNewVersionWaiting} from './registration'

/**
 * What holds for the whole app, over any page: no network, a newer version,
 * a browser that keeps large files in memory.
 */
export function StatusAlerts() {
  const offline = useOffline()
  const newVersion = useNewVersionWaiting()
  const holdsFilesInMemory = !isChromium()
  if (!offline && !newVersion && !holdsFilesInMemory) return null
  return (
    <div className="flex flex-col gap-3">
      {offline && (
        <Alert>
          <WifiOffIcon />
          <AlertTitle>Нет связи с интернетом</AlertTitle>
          <AlertDescription>
            Файлы на сервере откроются, когда связь вернётся.
          </AlertDescription>
        </Alert>
      )}
      {holdsFilesInMemory && (
        <Alert>
          <GlobeIcon />
          <AlertTitle>Лучше открыть в браузере Chrome</AlertTitle>
          <AlertDescription>
            В этом браузере файлы и папки больше 1 ГБ могут не загрузиться или
            не скачаться. Для них используйте браузер Chrome на компьютере.
          </AlertDescription>
        </Alert>
      )}
      {newVersion && (
        <Alert>
          <RefreshCwIcon />
          <AlertTitle>Доступна новая версия</AlertTitle>
          <AlertDescription>
            После обновления нужно будет снова подключиться. Если сейчас
            загружаются файлы, дождитесь конца загрузки.
          </AlertDescription>
          <div className="col-start-2 mt-3">
            <Button variant="outline" onClick={applyNewVersion}>
              <RefreshCwIcon />
              Обновить
            </Button>
          </div>
        </Alert>
      )}
    </div>
  )
}
