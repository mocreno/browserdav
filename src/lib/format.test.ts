import {expect, test} from 'vitest'

import {formatSize, plural} from './format'

test('plural picks the Russian form by the last digits', () => {
  const forms = ['файл', 'файла', 'файлов'] as const
  expect([1, 2, 5, 11, 12, 21, 22, 25, 111].map(n => plural(n, forms))).toEqual(
    [
      'файл',
      'файла',
      'файлов',
      'файлов',
      'файлов',
      'файл',
      'файла',
      'файлов',
      'файлов',
    ],
  )
})

test('sizes read with one decimal and a Russian unit', () => {
  expect(formatSize(512)).toBe('512 Б')
  expect(formatSize(340 * 1024)).toBe('340 КБ')
  expect(formatSize(12.5 * 1_048_576)).toBe('12,5 МБ')
  expect(formatSize(1.23 * 1_073_741_824)).toBe('1,2 ГБ')
})
