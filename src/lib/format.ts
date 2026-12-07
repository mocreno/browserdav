/** «1 файл», «3 файла», «5 файлов»: `plural(count, ['файл', 'файла', 'файлов'])`. */
export function plural(
  count: number,
  [one, few, many]: readonly [string, string, string],
): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few
  return many
}

const GIB = 1_073_741_824

/** Size for people: «340 КБ», «12,5 МБ», «1,2 ГБ». */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1_048_576) return decimal(bytes / 1024, 'КБ')
  if (bytes < GIB) return decimal(bytes / 1_048_576, 'МБ')
  return decimal(bytes / GIB, 'ГБ')
}

function decimal(value: number, unit: string): string {
  return `${String(Math.round(value * 10) / 10).replace('.', ',')} ${unit}`
}
