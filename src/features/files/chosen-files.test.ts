import {describe, expect, it} from 'vitest'

import {byChosenFolder, filesUnder, pickedFiles} from './chosen-files'

const fileEntry = (name: string) =>
  ({
    isFile: true,
    name,
    file: (resolve: (file: File) => void) => resolve(new File(['x'], name)),
  }) as unknown as FileSystemEntry

/** A folder the browser hands out one child at a time. */
const folderEntry = (name: string, children: FileSystemEntry[]) =>
  ({
    isFile: false,
    name,
    createReader: () => {
      const left = [...children]
      return {
        readEntries: (resolve: (portion: FileSystemEntry[]) => void) =>
          resolve(left.splice(0, 1)),
      }
    },
  }) as unknown as FileSystemEntry

const pathsOf = (chosen: {file: File; folders: string[]}[]) =>
  chosen.map(({file, folders}) => [...folders, file.name].join('/'))

describe('pickedFiles', () => {
  it('reads the folders of a file from its path in the chosen folder', () => {
    // jsdom's File has no path; a browser gives every file one, empty outside a folder.
    const withPath = (name: string, path: string) =>
      Object.defineProperty(new File(['x'], name), 'webkitRelativePath', {
        value: path,
      })
    const files = [
      withPath('сам.txt', ''),
      withPath('море.jpg', 'Фото/Лето/море.jpg'),
    ]

    expect(
      pickedFiles(files as unknown as FileList).map(each => each.folders),
    ).toEqual([[], ['Фото', 'Лето']])
  })
})

describe('filesUnder', () => {
  it('finds every file of a dropped folder, however many portions it comes in', async () => {
    const dropped = folderEntry('Фото', [
      fileEntry('а.jpg'),
      folderEntry('Лето', [fileEntry('море.jpg'), fileEntry('лес.jpg')]),
      folderEntry('Пустая', []),
      fileEntry('б.jpg'),
    ])

    expect(pathsOf(await filesUnder(dropped, []))).toEqual([
      'Фото/а.jpg',
      'Фото/Лето/море.jpg',
      'Фото/Лето/лес.jpg',
      'Фото/б.jpg',
    ])
  })
})

describe('byChosenFolder', () => {
  it('keeps the files of one chosen folder together, deep ones too', () => {
    const chosen = [
      {file: new File(['x'], 'сам.txt'), folders: []},
      {file: new File(['x'], 'а.jpg'), folders: ['Фото']},
      {file: new File(['x'], 'договор.pdf'), folders: ['Бумаги']},
      {file: new File(['x'], 'море.jpg'), folders: ['Фото', 'Лето']},
    ]

    const {folders, loose} = byChosenFolder(chosen)

    expect(pathsOf(loose)).toEqual(['сам.txt'])
    expect([...folders].map(([name, files]) => [name, pathsOf(files)])).toEqual(
      [
        ['Фото', ['Фото/а.jpg', 'Фото/Лето/море.jpg']],
        ['Бумаги', ['Бумаги/договор.pdf']],
      ],
    )
  })
})
