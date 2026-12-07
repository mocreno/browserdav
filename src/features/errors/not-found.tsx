import {Link} from '@tanstack/react-router'
import {ArrowLeftIcon, FileQuestionIcon} from 'lucide-react'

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

export function NotFound() {
  return (
    <Card className="mx-auto w-full max-w-xl md:mt-6">
      <CardContent>
        <Empty className="p-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileQuestionIcon />
            </EmptyMedia>
            <EmptyTitle>Страница не найдена</EmptyTitle>
            <EmptyDescription>Возможно, в адресе ошибка.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" asChild>
              <Link to="/">
                <ArrowLeftIcon />
                Вернуться к файлам
              </Link>
            </Button>
          </EmptyContent>
        </Empty>
      </CardContent>
    </Card>
  )
}
