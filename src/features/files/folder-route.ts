import {type DavPath} from '@/lib/webdav'

/**
 * What the app calls the connection's folder itself: the top of the
 * breadcrumb, its heading and the name of its archive.
 */
export const ROOT_FOLDER_NAME = 'Мои файлы'

/** The `?folder=` of a path: names never hold `/`, so it is the separator. */
export const folderSearch = (path: DavPath) =>
  path.length > 0 ? {folder: path.join('/')} : {}

export const pathFromSearch = (folder: string | undefined): DavPath =>
  folder ? folder.split('/').filter(Boolean) : []

export const folderNameOf = (path: DavPath) => path.at(-1) ?? ROOT_FOLDER_NAME
