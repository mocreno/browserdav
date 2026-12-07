/** A file the person chose, with the chosen folder it lay in. */
export type ChosenFile = {
  file: File
  /**
   * Folder names from the chosen folder down to the file's own; empty — the
   * file was chosen by itself.
   */
  folders: string[]
}

/** The browser can open a picker of a whole folder. */
export const picksFolders = () =>
  'webkitdirectory' in HTMLInputElement.prototype

/** Files of a file input: one that takes a folder gives each file its path from it. */
export const pickedFiles = (files: FileList | null): ChosenFile[] =>
  [...(files ?? [])].map(file => ({
    file,
    folders: file.webkitRelativePath.split('/').slice(0, -1),
  }))

/**
 * Dropped files and every file of the dropped folders. The dropped items
 * live only while the drop is handled: call it right in the handler.
 */
export async function droppedFiles(
  transfer: DataTransfer,
): Promise<ChosenFile[]> {
  const entries = [...transfer.items]
    .map(item => item.webkitGetAsEntry())
    .filter(entry => entry !== null)
  return (await Promise.all(entries.map(entry => filesUnder(entry, [])))).flat()
}

export async function filesUnder(
  entry: FileSystemEntry,
  folders: string[],
): Promise<ChosenFile[]> {
  if (entry.isFile)
    return [{file: await fileOf(entry as FileSystemFileEntry), folders}]
  const inside = [...folders, entry.name]
  const found: ChosenFile[] = []
  for (const child of await childrenOf(entry as FileSystemDirectoryEntry))
    found.push(...(await filesUnder(child, inside)))
  return found
}

const fileOf = (entry: FileSystemFileEntry) =>
  new Promise<File>((resolve, reject) => entry.file(resolve, reject))

/** The browser hands a folder out in portions and an empty one at the end. */
async function childrenOf(
  folder: FileSystemDirectoryEntry,
): Promise<FileSystemEntry[]> {
  const reader = folder.createReader()
  const children: FileSystemEntry[] = []
  for (;;) {
    const portion = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    )
    if (portion.length === 0) return children
    children.push(...portion)
  }
}

/** The chosen folders by name, each with all its files; files chosen by themselves apart. */
export function byChosenFolder(chosen: ChosenFile[]): {
  folders: Map<string, ChosenFile[]>
  loose: ChosenFile[]
} {
  const folders = new Map<string, ChosenFile[]>()
  const loose: ChosenFile[] = []
  for (const each of chosen) {
    const [folder] = each.folders
    if (folder === undefined) loose.push(each)
    else {
      const inFolder = folders.get(folder)
      if (inFolder) inFolder.push(each)
      else folders.set(folder, [each])
    }
  }
  return {folders, loose}
}
