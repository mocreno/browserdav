import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {expect, test} from 'vitest'

import {App} from '@/app'
import {folderUrlOf} from '@/features/session/session'
import {DavStatusError, deleteItem, listFolder} from '@/lib/webdav'
import {readZip} from '@/test/read-zip'

import {savedFiles} from './jsdom-gaps'
import {scenarioServer} from './scenario-server'

const server = scenarioServer()
const dav = {
  baseUrl: folderUrlOf(server.url)!,
  login: server.login,
  password: server.password,
}

const slow = {timeout: 60_000}
const user = userEvent.setup()

/** The address and the login are already in the form: only the password is typed. */
async function signIn(password: string) {
  const submit = await screen.findByRole('button', {name: 'Подключиться'}, slow)
  for (const [label, value] of [
    ['Адрес сервера', server.url],
    ['Логин', server.login],
  ] as const) {
    await user.clear(screen.getByLabelText(label))
    await user.type(screen.getByLabelText(label), value)
  }
  await user.clear(screen.getByLabelText('Пароль'))
  await user.type(screen.getByLabelText('Пароль'), password)
  await user.click(submit)
}

/** The connection line made as the README says. */
function connectionLine() {
  const url = new URL(server.url)
  url.username = encodeURIComponent(server.login)
  url.password = encodeURIComponent(server.password)
  return url.href
}

/**
 * One copied line fills all three fields: pasted into the address, then with
 * «Вставить из буфера обмена». Connecting is still the person's own click.
 */
async function signInWithCopiedLine() {
  const submit = await screen.findByRole('button', {name: 'Подключиться'}, slow)
  const address = screen.getByLabelText('Адрес сервера')
  const login = screen.getByLabelText('Логин')
  const password = screen.getByLabelText<HTMLInputElement>('Пароль')
  // Compared, not matched: a failed match would print the password.
  const passwordFilled = () => password.value === server.password
  const folderUrl = new URL(server.url).href

  await user.clear(address)
  await user.clear(login)
  await user.click(address)
  await user.paste(connectionLine())
  expect(address).toHaveValue(folderUrl)
  expect(login).toHaveValue(server.login)
  expect(passwordFilled()).toBe(true)

  // Something else in the clipboard changes no field; the line after it replaces them all.
  const pasteFromClipboard = screen.getByRole('button', {
    name: 'Вставить из буфера обмена',
  })
  await user.clear(address)
  await user.type(address, 'https://old.example/files/')
  await user.clear(login)
  await user.type(login, 'old-login')
  await user.clear(password)
  await user.type(password, 'old-password')
  await navigator.clipboard.writeText(folderUrl)
  await user.click(pasteFromClipboard)
  await screen.findByText('В буфере обмена нет данных для подключения')
  expect(address).toHaveValue('https://old.example/files/')
  expect(login).toHaveValue('old-login')

  await navigator.clipboard.writeText(connectionLine())
  await user.click(pasteFromClipboard)
  expect(
    screen.queryByText('В буфере обмена нет данных для подключения'),
  ).not.toBeInTheDocument()
  expect(address).toHaveValue(folderUrl)
  expect(login).toHaveValue(server.login)
  expect(passwordFilled()).toBe(true)
  await user.click(submit)
}

/** The phrase typed back as people do: pasted into the first of the 8 fields. */
async function enterKeyWithPhrase(phrase: string) {
  await user.click(
    await screen.findByRole(
      'button',
      {name: 'Применить ключ шифрования'},
      slow,
    ),
  )
  const first = await screen.findByLabelText('Часть 1', {}, slow)
  await user.click(first)
  await user.paste(phrase)
  await user.click(screen.getByRole('button', {name: 'Применить'}))
  await screen.findByRole('button', {name: 'Убрать ключ шифрования'}, slow)
}

async function openFolder(name: string) {
  await user.click(await screen.findByRole('link', {name}, slow))
  await screen.findByRole('heading', {name, level: 1}, slow)
}

async function goToRoot() {
  await user.click(screen.getByRole('link', {name: 'Мои файлы'}))
  await screen.findByRole('heading', {name: 'Мои файлы', level: 1}, slow)
}

/** «Действия» of a row, then one of its menu items. */
async function chooseAction(entryName: string, action: string) {
  await user.click(
    await screen.findByRole('button', {name: `Действия: ${entryName}`}, slow),
  )
  await user.click(await screen.findByRole('menuitem', {name: action}))
  return screen.findByRole(action === 'Удалить' ? 'alertdialog' : 'dialog')
}

const bytesOf = async (blob: Blob) =>
  Buffer.from(new Uint8Array(await blob.arrayBuffer()))

test('a person goes through the app with the mouse and the keyboard', async () => {
  const folder = `Проверка UI ${new Date().toISOString().slice(11, 19)}`
  const fileName = 'Заметка #1 «важное»? (черновик).txt'
  const content = 'Ключи от гаража — у соседа.'
  const plainContent = 'обычный файл без шифрования'

  // 1. The fields are typed in by hand.
  render(<App />)

  try {
    // A wrong password is explained; the right one leads straight to the files.
    await signIn('неверный-пароль')
    expect(
      await screen.findByText(/Логин или пароль не подходят/, {}, slow),
    ).toBeVisible()
    await signIn(server.password)
    await screen.findByRole('heading', {name: 'Мои файлы', level: 1}, slow)

    // 2. Without a key: a folder made with the keyboard only, and a file
    //    that goes to the server as it is.
    ;(await screen.findByRole('button', {name: 'Создать папку'}, slow)).focus()
    await user.keyboard('{Enter}')
    const createDialog = await screen.findByRole('dialog')
    expect(within(createDialog).getByLabelText('Название папки')).toHaveFocus()
    await user.keyboard(`${folder}{Enter}`)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), slow)
    await openFolder(folder)
    await user.upload(
      await screen.findByLabelText('Загрузить файлы', {}, slow),
      new File([plainContent], 'Обычный файл.txt', {type: 'text/plain'}),
    )
    expect(await screen.findByText('Обычный файл.txt', {}, slow)).toBeVisible()
    const onServer = await listFolder(dav, [folder])
    expect(onServer.entries.map(entry => entry.name)).toEqual([
      'Обычный файл.txt',
    ])

    // 3. A new phrase from pointer moves becomes the key.
    await user.click(
      screen.getByRole('button', {name: 'Применить ключ шифрования'}),
    )
    await user.click(
      await screen.findByRole('button', {name: 'Создать новую фразу'}),
    )
    const canvas = await screen.findByLabelText(
      'Поле для движений мышью или пальцем',
    )
    for (let index = 0; index < 80; index++)
      fireEvent.pointerMove(canvas, {clientX: index * 10, clientY: index * 3})
    await screen.findByText('Запишите фразу на бумаге', {}, slow)
    const phrase = within(
      screen.getByRole('list', {name: 'Новая фраза, 8 частей'}),
    )
      .getAllByRole('listitem')
      .map(item => item.textContent.slice(-8))
      .join(' ')
    expect(phrase).toMatch(/^([0-9a-f]{8} ){7}[0-9a-f]{8}$/)
    await user.click(
      screen.getByRole('button', {name: /Использовать эту фразу/}),
    )
    await screen.findByRole('button', {name: 'Убрать ключ шифрования'}, slow)

    // With the key an upload is encrypted: the list shows the real name and
    // marks the file; the plain one has no mark.
    // The list is read again with the key before the folder's buttons return.
    await user.upload(
      await screen.findByLabelText('Загрузить файлы', {}, slow),
      new File([content], fileName, {type: 'text/plain'}),
    )
    expect(await screen.findByText(fileName, {}, slow)).toBeVisible()
    expect(screen.getAllByText('Расшифрован')).toHaveLength(1)

    // Download: the decrypted bytes and the name the person gave.
    await user.click(screen.getByRole('button', {name: `Скачать: ${fileName}`}))
    await waitFor(() => expect(savedFiles).toHaveLength(1), slow)
    expect(savedFiles[0]!.name).toBe(fileName)
    expect(await bytesOf(savedFiles[0]!.file)).toEqual(Buffer.from(content))
    await user.click(
      screen.getByRole('button', {name: 'Скачать: Обычный файл.txt'}),
    )
    await waitFor(() => expect(savedFiles).toHaveLength(2), slow)
    expect(await bytesOf(savedFiles[1]!.file)).toEqual(
      Buffer.from(plainContent),
    )

    // Rename, the menu opened and walked with the keyboard.
    const renamed = 'Заметка #2?.txt'
    screen.getByRole('button', {name: `Действия: ${fileName}`}).focus()
    await user.keyboard('{Enter}')
    // A menu opened from the keyboard starts on its first item.
    await screen.findByRole('menu')
    expect(screen.getByRole('menuitem', {name: 'Переименовать'})).toHaveFocus()
    await user.keyboard('{Enter}')
    const renameDialog = await screen.findByRole('dialog')
    const field = within(renameDialog).getByLabelText('Новое имя')
    await waitFor(() => expect(field).toHaveFocus())
    await user.clear(field)
    await user.type(field, renamed)
    await user.click(
      within(renameDialog).getByRole('button', {name: 'Сохранить'}),
    )
    expect(await screen.findByText(renamed, {}, slow)).toBeVisible()
    await waitFor(() => expect(screen.queryByText(fileName)).toBeNull(), slow)

    // 4. The key taken away: the file is marked encrypted and its name is
    //    the one on the server; the plain one stays as it was.
    await user.click(
      screen.getByRole('button', {name: 'Убрать ключ шифрования'}),
    )
    expect(await screen.findByText('Зашифрован', {}, slow)).toBeVisible()
    expect(screen.getByText('Обычный файл.txt')).toBeVisible()
    expect(screen.queryByText(renamed)).toBeNull()

    // Another password opens nothing here, and the person is told so.
    await user.click(
      screen.getByRole('button', {name: 'Применить ключ шифрования'}),
    )
    await user.click(await screen.findByRole('tab', {name: 'Пароль'}, slow))
    await user.type(
      screen.getByLabelText('Пароль шифрования'),
      'совсем другой пароль',
    )
    await user.click(screen.getByRole('button', {name: 'Применить'}))
    expect(
      await screen.findByText('Зашифрован другим ключом', {}, slow),
    ).toBeVisible()
    expect(
      screen.getByText('Ключ не расшифровал ни одного файла в этой папке'),
    ).toBeVisible()

    // 5. Disconnect: the form keeps the address and the login. Back in with
    //    one copied line; the same phrase reads the file.
    await user.click(screen.getByRole('button', {name: 'Отключиться'}))
    expect(await screen.findByLabelText('Адрес сервера', {}, slow)).toHaveValue(
      server.url,
    )
    expect(screen.getByLabelText('Логин')).toHaveValue(server.login)
    await signInWithCopiedLine()
    // The address kept the open folder: the person is back where they were.
    await screen.findByRole('heading', {name: folder, level: 1}, slow)
    await enterKeyWithPhrase(phrase)
    expect(await screen.findByText(renamed, {}, slow)).toBeVisible()

    // A nested folder; the file moves there and the toast says so.
    await user.click(screen.getByRole('button', {name: 'Создать папку'}))
    await user.type(
      within(await screen.findByRole('dialog')).getByLabelText(
        'Название папки',
      ),
      'Вложенная',
    )
    await user.click(screen.getByRole('button', {name: 'Создать'}))
    await screen.findByRole('link', {name: 'Вложенная'}, slow)
    const moveDialog = await chooseAction(renamed, 'Переместить')
    await user.click(
      await within(moveDialog).findByRole('radio', {name: 'Вложенная'}, slow),
    )
    await user.click(
      within(moveDialog).getByRole('button', {name: 'Переместить'}),
    )
    expect(
      await screen.findByText('Перемещено в папку «Вложенная»', {}, slow),
    ).toBeVisible()
    await waitFor(() => expect(screen.queryByText(renamed)).toBeNull(), slow)

    // The open folder as an archive: jsdom has no file picker, so it is
    // gathered in memory and handed to the browser like a download.
    await user.click(screen.getByRole('button', {name: 'Скачать архивом'}))
    await user.click(
      await screen.findByRole('button', {name: 'Сохранить архив'}, slow),
    )
    await waitFor(() => expect(savedFiles).toHaveLength(3), slow)
    expect(savedFiles[2]!.name).toBe(`${folder}.zip`)
    const archived = readZip(await bytesOf(savedFiles[2]!.file)).entries
    expect(
      Object.fromEntries(
        archived.map(entry => [entry.name, entry.content.toString()]),
      ),
    ).toEqual({
      [`${folder}/`]: '',
      [`${folder}/Вложенная/`]: '',
      [`${folder}/Обычный файл.txt`]: plainContent,
      [`${folder}/Вложенная/${renamed}`]: content,
    })
    await waitFor(
      () =>
        expect(
          screen.queryByRole('button', {name: 'Сохранить архив'}),
        ).toBeNull(),
      slow,
    )

    // A whole folder: its folders are made as they are, its files encrypted.
    // A folder of the same name is not uploaded a second time.
    const inAlbum = (name: string, path: string) =>
      Object.defineProperty(new File([content], name), 'webkitRelativePath', {
        value: path,
      })
    const album = [
      inAlbum('раз.txt', 'Альбом/раз.txt'),
      inAlbum('два.txt', 'Альбом/Лето/два.txt'),
    ]
    // user.upload hands an input without `multiple` only one file.
    fireEvent.change(screen.getByLabelText('Загрузить папку'), {
      target: {files: album},
    })
    await screen.findByRole('link', {name: 'Альбом'}, slow)
    await waitFor(async () => {
      const [inFolder, deeper] = await Promise.all([
        listFolder(dav, [folder, 'Альбом']),
        listFolder(dav, [folder, 'Альбом', 'Лето']),
      ])
      expect(
        inFolder.entries.map(entry =>
          entry.kind === 'folder' ? entry.name : entry.name.split('.').at(-1),
        ),
      ).toEqual(expect.arrayContaining(['Лето', 'encrypted']))
      expect(deeper.entries).toHaveLength(1)
    }, slow)
    await waitFor(
      () => expect(screen.queryByText(/^Загрузка/)).toBeNull(),
      slow,
    )
    fireEvent.change(screen.getByLabelText('Загрузить папку'), {
      target: {files: album},
    })
    expect(
      await screen.findByText('Папка «Альбом» не загружена', {}, slow),
    ).toBeVisible()
    expect((await listFolder(dav, [folder, 'Альбом'])).entries).toHaveLength(2)

    // Delete it there, after the question.
    await openFolder('Вложенная')
    const deleteDialog = await chooseAction(renamed, 'Удалить')
    expect(
      within(deleteDialog).getByText(`Удалить файл «${renamed}»?`),
    ).toBeVisible()
    await user.click(
      within(deleteDialog).getByRole('button', {name: 'Удалить'}),
    )
    expect(await screen.findByText('Эта папка пуста', {}, slow)).toBeVisible()
    await goToRoot()
  } finally {
    // A run that failed before creating the folder has nothing to clean up.
    await deleteItem(dav, [folder], 'folder').catch((error: unknown) => {
      if (!(error instanceof DavStatusError && error.status === 404))
        throw error
    })
  }
})
