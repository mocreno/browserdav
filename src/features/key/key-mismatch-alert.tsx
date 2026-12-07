import {KeyRoundIcon, TriangleAlertIcon} from 'lucide-react'

import {Alert, AlertDescription, AlertTitle} from '@/components/ui/alert'
import {Button} from '@/components/ui/button'

/**
 * The folder has encrypted files and the applied key opened none: the phrase
 * is likely mistyped, and files uploaded now could only be opened with the
 * same mistake.
 */
export function KeyMismatchAlert({onEnterAgain}: {onEnterAgain: () => void}) {
  return (
    <Alert>
      <TriangleAlertIcon />
      <AlertTitle>Ключ не расшифровал ни одного файла в этой папке</AlertTitle>
      <AlertDescription>
        Возможно, фраза или пароль введены с ошибкой. Новые файлы зашифруются
        этим же ключом — проверьте его, прежде чем загружать.
      </AlertDescription>
      <div className="col-start-2 mt-3">
        <Button variant="outline" onClick={onEnterAgain}>
          <KeyRoundIcon />
          Применить другой ключ
        </Button>
      </div>
    </Alert>
  )
}
