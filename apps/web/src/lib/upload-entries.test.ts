/// <reference types="bun" />
import { expect, test } from "bun:test"

import {
  addEntries,
  groupEntries,
  toShareFile,
  type UploadEntry,
} from "./upload-entries"

function entry(path: string, content = "x"): UploadEntry {
  return { path, file: new File([content], path.split("/").pop() ?? path) }
}

const paths = (entries: UploadEntry[]) => entries.map((item) => item.path)

test("renames files and folders whose top-level name is already taken", () => {
  const current = [entry("photo.png"), entry("docs/a.txt")]
  const incoming = [
    entry("photo.png"),
    entry("photo.png"),
    entry("docs/a.txt"),
    entry("docs/sub/b.txt"),
    entry(".env"),
  ]

  const merged = addEntries(current, incoming)

  expect(paths(merged)).toEqual([
    "photo.png",
    "docs/a.txt",
    "photo (1).png",
    "photo (2).png",
    "docs (1)/a.txt",
    "docs (1)/sub/b.txt",
    ".env",
  ])
  // A renamed loose file carries its new name; files in folders keep theirs.
  expect(merged.map((item) => item.file.name)).toEqual([
    "photo.png",
    "a.txt",
    "photo (1).png",
    "photo (2).png",
    "a.txt",
    "b.txt",
    ".env",
  ])
})

test("groups entries into loose files and folders", () => {
  const loose = entry("notes.txt")
  const groups = groupEntries([
    entry("photos/a.jpg", "12"),
    loose,
    entry("photos/raw/b.jpg", "345"),
  ])

  expect(groups).toEqual([
    { kind: "folder", name: "photos", fileCount: 2, size: 5 },
    { kind: "file", name: "notes.txt", file: loose.file },
  ])
})

test("shares one loose file as it is and zips everything else", async () => {
  const loose = entry("notes.txt")
  const ignoreProgress = () => {}

  expect(await toShareFile([loose], ignoreProgress)).toBe(loose.file)

  const folder = await toShareFile([entry("photos/a.jpg")], ignoreProgress)
  expect(folder.name).toBe("photos.zip")
  expect(folder.type).toBe("application/zip")

  const mixed = await toShareFile(
    [loose, entry("photos/a.jpg"), entry("photos/b.jpg")],
    ignoreProgress
  )
  expect(mixed.name).toBe("3 files.zip")
})
