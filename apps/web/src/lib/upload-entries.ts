import { createZip, zipSize } from "@/lib/zip"

/**
 * A file picked for upload. `path` is where it lands in the Share: a bare name
 * for a loose file, or `folder/sub/name` for a file that came with a folder.
 */
export type UploadEntry = {
  path: string
  file: File
}

/** One row of the picked-files list: a loose file or a whole folder. */
export type UploadGroup =
  | { kind: "file"; name: string; file: File }
  | { kind: "folder"; name: string; fileCount: number; size: number }

function topLevelName(path: string): string {
  return path.split("/", 1)[0]
}

function isInFolder(entry: UploadEntry): boolean {
  return entry.path.includes("/")
}

/** `photo.png` → `photo (1).png`; folders get the counter at the end. */
function uniqueName(
  name: string,
  kind: UploadGroup["kind"],
  taken: ReadonlySet<string>
): string {
  if (!taken.has(name)) return name

  const dot = kind === "file" ? name.lastIndexOf(".") : -1
  const stem = dot > 0 ? name.slice(0, dot) : name
  const extension = dot > 0 ? name.slice(dot) : ""

  for (let counter = 1; ; counter++) {
    const candidate = `${stem} (${counter})${extension}`
    if (!taken.has(candidate)) return candidate
  }
}

/**
 * Appends newly picked entries, renaming any file or folder whose top-level
 * name is already in use so every path in the Share stays unique.
 */
export function addEntries(
  current: readonly UploadEntry[],
  incoming: readonly UploadEntry[]
): UploadEntry[] {
  const taken = new Set(current.map((entry) => topLevelName(entry.path)))
  const folderNames = new Map<string, string>()

  const renamed = incoming.map((entry) => {
    const original = topLevelName(entry.path)

    if (!isInFolder(entry)) {
      const name = uniqueName(original, "file", taken)
      taken.add(name)
      if (name === original) return entry

      // A loose file is listed and shared under its own name, so the rename
      // goes on the File itself (a wrapper; the bytes are not copied).
      const { type, lastModified } = entry.file
      return {
        path: name,
        file: new File([entry.file], name, { type, lastModified }),
      }
    }

    let name = folderNames.get(original)
    if (!name) {
      name = uniqueName(original, "folder", taken)
      taken.add(name)
      folderNames.set(original, name)
    }
    return { ...entry, path: name + entry.path.slice(original.length) }
  })

  return [...current, ...renamed]
}

/** Removes a loose file or a whole folder by its top-level name. */
export function removeGroup(
  entries: readonly UploadEntry[],
  name: string
): UploadEntry[] {
  return entries.filter((entry) => topLevelName(entry.path) !== name)
}

export function groupEntries(entries: readonly UploadEntry[]): UploadGroup[] {
  const groups = new Map<string, UploadGroup>()

  for (const entry of entries) {
    const name = topLevelName(entry.path)

    if (!isInFolder(entry)) {
      groups.set(name, { kind: "file", name, file: entry.file })
      continue
    }

    const group = groups.get(name)
    if (group?.kind === "folder") {
      group.fileCount += 1
      group.size += entry.file.size
    } else {
      groups.set(name, {
        kind: "folder",
        name,
        fileCount: 1,
        size: entry.file.size,
      })
    }
  }

  return [...groups.values()]
}

/** A single loose file is shared as it is; anything else is zipped first. */
export function needsZip(entries: readonly UploadEntry[]): boolean {
  return entries.length !== 1 || entries.some(isInFolder)
}

/** Size of the object the Share will hold, known before anything is read. */
export function shareSize(entries: readonly UploadEntry[]): number {
  return needsZip(entries) ? zipSize(entries) : entries[0].file.size
}

function zipName(entries: readonly UploadEntry[]): string {
  const names = new Set(entries.map((entry) => topLevelName(entry.path)))
  const [only] = names
  return only && names.size === 1
    ? `${only}.zip`
    : `${entries.length} files.zip`
}

/**
 * Turns the picked entries into the one file a Share holds. `onZipProgress`
 * receives a fraction (0–1) and is only called when `needsZip` holds.
 */
export async function toShareFile(
  entries: readonly UploadEntry[],
  onZipProgress: (fraction: number) => void
): Promise<File> {
  if (!needsZip(entries)) return entries[0].file

  const zip = await createZip(entries, onZipProgress)
  return new File([zip], zipName(entries), { type: zip.type })
}

function readFileEntry(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject))
}

/** `readEntries` returns a directory in batches; an empty batch ends it. */
async function readDirectory(
  entry: FileSystemDirectoryEntry
): Promise<FileSystemEntry[]> {
  const reader = entry.createReader()
  const children: FileSystemEntry[] = []

  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject)
    )
    if (batch.length === 0) return children
    children.push(...batch)
  }
}

async function walkEntry(entry: FileSystemEntry): Promise<UploadEntry[]> {
  if (entry.isFile) {
    const file = await readFileEntry(entry as FileSystemFileEntry)
    return [{ path: entry.fullPath.replace(/^\//, ""), file }]
  }

  const children = await readDirectory(entry as FileSystemDirectoryEntry)
  const nested = await Promise.all(children.map(walkEntry))
  return nested.flat()
}

/**
 * Reads a drop or paste, walking into dropped folders. The items must be
 * captured synchronously: the browser empties a DataTransfer once the event
 * handler returns.
 */
export function entriesFromDataTransfer(
  dataTransfer: DataTransfer
): Promise<UploadEntry[]> {
  const pending = Array.from(dataTransfer.items)
    .filter((item) => item.kind === "file")
    .map((item): Promise<UploadEntry[]> => {
      const entry = item.webkitGetAsEntry()
      if (entry) return walkEntry(entry)

      // Not backed by the file system, e.g. a pasted screenshot.
      const file = item.getAsFile()
      return Promise.resolve(file ? [{ path: file.name, file }] : [])
    })

  return Promise.all(pending).then((nested) => nested.flat())
}

/** Reads a file input; a folder input carries each file's relative path. */
export function entriesFromFileList(files: FileList): UploadEntry[] {
  return Array.from(files, (file) => ({
    path: file.webkitRelativePath || file.name,
    file,
  }))
}
