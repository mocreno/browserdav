import {useEffect} from 'react'

import {useRouter, type ErrorComponentProps} from '@tanstack/react-router'
import {RotateCcwIcon, ServerCrashIcon} from 'lucide-react'

import {Button} from '@/components/ui/button'
import {Card, CardContent} from '@/components/ui/card'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'

/**
 * A page whose code failed or whose server answered what the app does not
 * expect. The app has no server of its own to report to: the error stays in
 * the browser console.
 */
export function RouteError({error, reset}: ErrorComponentProps) {
  const router = useRouter()
  useEffect(() => console.error(error), [error])

  const retry = () => {
    reset()
    void router.invalidate()
  }
  return (
    <Card className="mx-auto w-full max-w-xl md:mt-6">
      <CardContent>
        <Empty className="p-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ServerCrashIcon />
            </EmptyMedia>
            <EmptyTitle>Что-то пошло не так</EmptyTitle>
            <EmptyDescription>
              Попробуйте ещё раз. Если ошибка повторится, обновите страницу —
              файлы на сервере от этого не пострадают.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={retry}>
              <RotateCcwIcon />
              Попробовать ещё раз
            </Button>
          </EmptyContent>
        </Empty>
      </CardContent>
    </Card>
  )
}
