import { Button } from "@transferflow/ui/components/button"
import { toast } from "@transferflow/ui/components/toast"
import { useAsRef } from "@transferflow/ui/hooks/use-as-ref"
import { Upload } from "lucide-react"
import * as React from "react"

import {
  entriesFromDataTransfer,
  entriesFromFileList,
  type UploadEntry,
} from "@/lib/upload-entries"

/**
 * Drop target for files and folders. Clicking it (or Enter/Space) opens the
 * file picker; the two buttons pick files or a whole folder. Everything picked
 * is reported through `onAdd`, with folder contents already expanded.
 */
export function UploadDropzone({
  disabled,
  hint,
  onAdd,
}: {
  disabled: boolean
  hint: string
  onAdd: (entries: UploadEntry[]) => void
}) {
  const filesInputRef = React.useRef<HTMLInputElement>(null)
  const folderInputRef = React.useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = React.useState(false)

  // React has no prop for this attribute, so it is set on the element. It is
  // non-standard, but every desktop browser uses it to pick a folder.
  React.useEffect(() => {
    if (folderInputRef.current) folderInputRef.current.webkitdirectory = true
  }, [])

  const onInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) {
      onAdd(entriesFromFileList(event.target.files))
    }
    event.target.value = ""
  }

  // Walking a dropped folder is async, so report to the latest `onAdd`.
  const onAddRef = useAsRef(onAdd)
  const addFromDataTransfer = (dataTransfer: DataTransfer) => {
    entriesFromDataTransfer(dataTransfer).then(
      (entries) => onAddRef.current(entries),
      () => toast.error("Could not read those files")
    )
  }

  return (
    <div
      role="region"
      tabIndex={disabled ? undefined : 0}
      aria-disabled={disabled}
      aria-label="Add files or a folder"
      data-dragging={isDragging ? "" : undefined}
      data-disabled={disabled ? "" : undefined}
      className="relative flex min-h-36 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 transition-colors outline-none select-none hover:bg-accent/30 focus-visible:border-ring/50 data-dragging:border-primary/30 data-dragging:bg-accent/30 data-disabled:pointer-events-none"
      onClick={() => filesInputRef.current?.click()}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          filesInputRef.current?.click()
        }
      }}
      onDragOver={(event) => {
        event.preventDefault()
        setIsDragging(true)
      }}
      onDragLeave={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        ) {
          return
        }
        setIsDragging(false)
      }}
      onDrop={(event) => {
        event.preventDefault()
        setIsDragging(false)
        addFromDataTransfer(event.dataTransfer)
      }}
      onPaste={(event) => {
        if (event.clipboardData.files.length === 0) return
        event.preventDefault()
        addFromDataTransfer(event.clipboardData)
      }}
    >
      <div className="flex flex-col items-center gap-2 text-center">
        <div className="flex items-center justify-center rounded-full border p-2.5">
          <Upload />
        </div>
        <p className="text-sm font-medium">Drop files or a folder here</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
        <div
          className="flex gap-2"
          onClick={(event) => event.stopPropagation()}
        >
          <Button
            variant="outline"
            type="button"
            size="sm"
            disabled={disabled}
            onClick={() => filesInputRef.current?.click()}
          >
            Browse files
          </Button>
          <Button
            variant="outline"
            type="button"
            size="sm"
            disabled={disabled}
            onClick={() => folderInputRef.current?.click()}
          >
            Browse folder
          </Button>
        </div>
      </div>

      <input
        ref={filesInputRef}
        type="file"
        multiple
        tabIndex={-1}
        className="sr-only"
        disabled={disabled}
        onClick={(event) => event.stopPropagation()}
        onChange={onInputChange}
      />
      <input
        ref={folderInputRef}
        type="file"
        tabIndex={-1}
        className="sr-only"
        disabled={disabled}
        onClick={(event) => event.stopPropagation()}
        onChange={onInputChange}
      />
    </div>
  )
}
