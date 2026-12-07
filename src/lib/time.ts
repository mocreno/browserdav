import dayjs from 'dayjs'

import 'dayjs/locale/ru'

dayjs.locale('ru')

/** The reader's local date of a server moment: «13.10.2026». */
export function formatMomentDate(iso: string): string {
  return dayjs(iso).format('DD.MM.YYYY')
}

/** A date of an HTTP header (`Tue, 24 Nov 2026 11:44:15 GMT`) as an ISO moment. */
export function fromHttpDate(httpDate: string): string | null {
  const time = Date.parse(httpDate)
  return Number.isNaN(time) ? null : new Date(time).toISOString()
}
