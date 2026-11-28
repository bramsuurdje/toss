/// <reference types="bun" />
import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createZip, zipSize, type ZipEntry } from "./zip"

// Archives are checked with Info-ZIP's `unzip`, an independent reader that
// verifies every CRC. It ships with macOS and most Linux distributions.

let workDir: string

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "toss-zip-"))
})

afterAll(async () => {
  await rm(workDir, { recursive: true, force: true })
})

async function writeZip(name: string, entries: ZipEntry[]): Promise<string> {
  const path = join(workDir, name)
  await Bun.write(path, await createZip(entries))
  return path
}

function unzip(...args: string[]) {
  const result = Bun.spawnSync(["unzip", ...args])
  return { exitCode: result.exitCode, output: result.stdout.toString() }
}

test("extracts to the original files, including nested and non-ASCII paths", async () => {
  const contents = {
    "notes.txt": "hello toss",
    "photos/2026/zomer in Zeeland.txt": "strand",
    "photos/日本語.bin": "\u0000\u0001\u0002",
    "photos/empty.txt": "",
  }
  const entries = Object.entries(contents).map(([path, text]) => ({
    path,
    file: new File([text], path.split("/").pop() ?? path),
  }))

  const zipPath = await writeZip("mixed.zip", entries)
  const outDir = join(workDir, "mixed")

  expect(unzip("-tq", zipPath).exitCode).toBe(0)
  expect(unzip("-q", zipPath, "-d", outDir).exitCode).toBe(0)

  for (const [path, text] of Object.entries(contents)) {
    expect(await readFile(join(outDir, path), "utf8")).toBe(text)
  }
})

test("reports the progress of the read pass as a fraction", async () => {
  const fractions: number[] = []
  await createZip(
    [
      { path: "a.bin", file: new File([new Uint8Array(300_000)], "a.bin") },
      { path: "b.bin", file: new File([new Uint8Array(100_000)], "b.bin") },
    ],
    (fraction) => fractions.push(fraction)
  )

  expect(fractions.at(-1)).toBe(1)
  expect(fractions).toEqual([...fractions].sort((a, b) => a - b))
})

test("predicts the archive size without reading the files", async () => {
  const entries = [
    { path: "a.txt", file: new File(["abc"], "a.txt") },
    { path: "dir/ü.txt", file: new File(["defgh"], "ü.txt") },
  ]

  expect(zipSize(entries)).toBe((await createZip(entries)).size)
})

test("switches to zip64 when there are more entries than 16 bits can count", async () => {
  const empty = new File([], "empty")
  const entries = Array.from({ length: 65_536 }, (_, index) => ({
    path: `files/${index}`,
    file: empty,
  }))

  const zipPath = await writeZip("many.zip", entries)
  const check = unzip("-tq", zipPath)

  expect(check.exitCode).toBe(0)
  expect(check.output).toContain("No errors detected")
  expect(unzip("-Z1", zipPath).output.trim().split("\n")).toHaveLength(65_536)
})
