import {Progress} from '@/components/ui/progress'
import {formatSize} from '@/lib/format'
import {type DavQuota} from '@/lib/webdav'

/** RFC 4331 space, when the server reports it: a bar when both parts are known. */
export function StorageUsage({
  quota: {usedBytes, freeBytes},
}: {
  quota: DavQuota
}) {
  const full = freeBytes === 0
  const total =
    usedBytes !== null && freeBytes !== null ? usedBytes + freeBytes : null
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p>
        {total !== null
          ? `Занято ${formatSize(usedBytes!)} из ${formatSize(total)}`
          : usedBytes !== null
            ? `Занято ${formatSize(usedBytes)}`
            : `Свободно ${formatSize(freeBytes!)}`}
      </p>
      {total !== null && (
        <Progress
          value={total > 0 ? (usedBytes! / total) * 100 : 0}
          aria-label="Занятое место"
          className="h-2 w-full max-w-64"
        />
      )}
      {full && (
        <p className="text-destructive">
          Места не осталось: новые файлы не загрузятся, пока вы не удалите
          ненужные.
        </p>
      )}
    </div>
  )
}
