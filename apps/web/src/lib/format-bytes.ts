/** `1536` → `1.5 KB`, `2147483648` → `2 GB`. One decimal, dropped when zero. */
export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B"
  const sizes = ["B", "KB", "MB", "GB", "TB"]
  const i = Math.floor(Math.log(bytes) / Math.log(1024))
  return `${Number((bytes / 1024 ** i).toFixed(1))} ${sizes[i]}`
}
