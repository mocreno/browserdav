type SaveFilePickerOptions = {
  suggestedName: string
  types?: {description: string; accept: Record<string, string[]>}[]
}

declare global {
  interface Window {
    /** File System Access, in Chromium on computers; not in TypeScript's DOM types. */
    showSaveFilePicker?: (
      options: SaveFilePickerOptions,
    ) => Promise<FileSystemFileHandle>
  }
}

/**
 * The browser lets the page write a file the person chooses, as the bytes
 * come; elsewhere a file gathers whole in memory before it is saved.
 */
export const writesChosenFile = () => window.showSaveFilePicker !== undefined

/**
 * The browser's «save as» dialog. Call it from the person's click: the
 * browser shows it only then. `null` when the person closed the dialog.
 *
 * The bytes go beside the file and take its place only on close: an aborted
 * write leaves the chosen file as the dialog left it (a new one empty).
 */
export async function chooseFileToWrite(
  options: SaveFilePickerOptions,
): Promise<FileSystemWritableFileStream | null> {
  let handle: FileSystemFileHandle
  try {
    handle = await window.showSaveFilePicker!(options)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError')
      return null
    throw error
  }
  return handle.createWritable()
}

/** Hands a file gathered in memory to the browser's downloads. */
export function saveFileToDisk(file: File): void {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 100)
}
