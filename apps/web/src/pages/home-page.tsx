import {
  INTERNAL_MAX_FILE_SIZE_BYTES,
  MAX_FILE_SIZE_BYTES,
  RETENTION_LABELS,
  RETENTION_OPTIONS,
  retentionExpiresAt,
  type Retention,
} from "@transferflow/shared"
import { Folder, X } from "lucide-react"
import * as React from "react"

import { Button } from "@transferflow/ui/components/button"
import { Card, CardContent, CardFooter } from "@transferflow/ui/components/card"
import {
  FileUpload,
  FileUploadItem,
  FileUploadItemMetadata,
  FileUploadItemPreview,
  FileUploadList,
} from "@transferflow/ui/components/file-upload"
import { Label } from "@transferflow/ui/components/label"
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@transferflow/ui/components/select"
import {
  UploadButton,
  type UploadButtonPhase,
} from "@transferflow/ui/components/upload-button"

import { UploadDropzone } from "@/components/upload-dropzone"
import { completeShare, createShare } from "@/lib/api"
import { formatBytes } from "@/lib/format-bytes"
import { hasUnlimitedUpload } from "@/lib/internal-key"
import {
  addEntries,
  groupEntries,
  needsZip,
  removeGroup,
  shareSize,
  toShareFile,
  type UploadEntry,
} from "@/lib/upload-entries"
import { addUploadHistoryEntry } from "@/lib/upload-history"
import { uploadShare } from "@/lib/upload"
import { toast } from "@transferflow/ui/components/toast"
import { useNavigate } from "react-router-dom"

const SUCCESS_HOLD_MS = 720

type UploadUiState = {
  phase: UploadButtonPhase
  progress: number
  label: string
}

type UploadUiAction =
  | { type: "start" }
  | { type: "progress"; progress: number; label: string }
  | { type: "success" }
  | { type: "reset" }

const initialUploadUi: UploadUiState = {
  phase: "idle",
  progress: 0,
  label: "",
}

function uploadUiReducer(
  state: UploadUiState,
  action: UploadUiAction
): UploadUiState {
  switch (action.type) {
    case "start":
      return { phase: "uploading", progress: 0, label: "Preparing…" }
    case "progress":
      return {
        ...state,
        progress: action.progress,
        label: action.label,
      }
    case "success":
      return { ...state, phase: "success", progress: 100, label: "Done" }
    case "reset":
      return initialUploadUi
    default:
      return state
  }
}

function wait(ms: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

/** Where the progress bar stands once the zip is built, when there is one. */
const ZIP_PROGRESS_END = 20
const UPLOAD_PROGRESS_END = 95

function RemoveButton({
  name,
  disabled,
  onRemove,
}: {
  name: string
  disabled: boolean
  onRemove: (name: string) => void
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8 shrink-0"
      type="button"
      disabled={disabled}
      onClick={() => onRemove(name)}
    >
      <X />
      <span className="sr-only">Remove {name}</span>
    </Button>
  )
}

export function HomePage() {
  const navigate = useNavigate()
  const [entries, setEntries] = React.useState<UploadEntry[]>([])
  const [retention, setRetention] = React.useState<Retention>("24h")
  const [uploadUi, dispatchUploadUi] = React.useReducer(
    uploadUiReducer,
    initialUploadUi
  )

  const isUploading = uploadUi.phase !== "idle"
  const sizeLimit = hasUnlimitedUpload()
    ? INTERNAL_MAX_FILE_SIZE_BYTES
    : MAX_FILE_SIZE_BYTES

  const groups = React.useMemo(() => groupEntries(entries), [entries])
  const looseFiles = React.useMemo(
    () =>
      groups.flatMap((group) => (group.kind === "file" ? [group.file] : [])),
    [groups]
  )

  const onAdd = (incoming: UploadEntry[]) => {
    if (incoming.length === 0) {
      toast.error("Nothing to add", {
        description: "That folder has no files in it.",
      })
      return
    }

    const next = addEntries(entries, incoming)
    if (shareSize(next) > sizeLimit) {
      toast.error("Too large", {
        description: `A share can hold up to ${formatBytes(sizeLimit)} in total.`,
      })
      return
    }

    setEntries(next)
  }

  const onRemove = (name: string) => {
    setEntries((current) => removeGroup(current, name))
  }

  const onShare = async () => {
    if (entries.length === 0) {
      toast.error("Choose a file")
      return
    }

    dispatchUploadUi({ type: "start" })

    try {
      const uploadStart = needsZip(entries) ? ZIP_PROGRESS_END : 8
      const file = await toShareFile(entries, (fraction) => {
        dispatchUploadUi({
          type: "progress",
          progress: Math.round(fraction * ZIP_PROGRESS_END),
          label: "Zipping…",
        })
      })

      const { id, upload } = await createShare({
        filename: file.name,
        contentType: file.type || "application/octet-stream",
        size: file.size,
        retention,
      })

      dispatchUploadUi({
        type: "progress",
        progress: uploadStart,
        label: "Uploading…",
      })

      const parts = await uploadShare(file, upload, (percent) => {
        dispatchUploadUi({
          type: "progress",
          progress:
            uploadStart +
            Math.round((percent / 100) * (UPLOAD_PROGRESS_END - uploadStart)),
          label: "Uploading…",
        })
      })

      dispatchUploadUi({
        type: "progress",
        progress: 96,
        label: "Finishing…",
      })
      await completeShare(id, parts)
      addUploadHistoryEntry({
        id,
        filename: file.name,
        expiresAt: retentionExpiresAt(retention),
      })
      dispatchUploadUi({ type: "success" })
      await wait(SUCCESS_HOLD_MS)
      navigate(`/d/${id}`, { replace: true })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Upload failed")
      dispatchUploadUi({ type: "reset" })
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 py-6">
      <p className="text-center text-sm text-muted-foreground">
        Upload files or a folder, pick how long the link works, and share it.
      </p>

      <Card>
        <CardContent className="flex flex-col gap-6 pt-6">
          <div className="flex flex-col gap-2">
            <UploadDropzone
              disabled={isUploading}
              hint={`Up to ${formatBytes(sizeLimit)} in total.`}
              onAdd={onAdd}
            />

            {groups.length > 0 ? (
              // FileUpload only renders the rows here: it owns the previews
              // of the loose files. Picking and removing happen above.
              <FileUpload value={looseFiles} disabled={isUploading}>
                <FileUploadList forceMount className="max-h-72 overflow-y-auto">
                  {groups.map((group) =>
                    group.kind === "file" ? (
                      <FileUploadItem key={group.name} value={group.file}>
                        <FileUploadItemPreview />
                        <FileUploadItemMetadata />
                        <RemoveButton
                          name={group.name}
                          disabled={isUploading}
                          onRemove={onRemove}
                        />
                      </FileUploadItem>
                    ) : (
                      <div
                        key={group.name}
                        role="listitem"
                        className="relative flex items-center gap-2.5 rounded-md border p-3"
                      >
                        <div className="relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded border bg-accent/50 [&>svg]:size-10">
                          <Folder />
                        </div>
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-sm font-medium">
                            {group.name}
                          </span>
                          <span className="truncate text-xs text-muted-foreground">
                            {group.fileCount === 1
                              ? "1 file"
                              : `${group.fileCount} files`}{" "}
                            · {formatBytes(group.size)}
                          </span>
                        </div>
                        <RemoveButton
                          name={group.name}
                          disabled={isUploading}
                          onRemove={onRemove}
                        />
                      </div>
                    )
                  )}
                </FileUploadList>
              </FileUpload>
            ) : null}
          </div>

          <div className="flex flex-col gap-3 text-sm">
            <Label htmlFor="retention">
              How long should the link be valid?
            </Label>
            <Select
              value={retention}
              onValueChange={(value) => {
                if (value) setRetention(value as Retention)
              }}
              disabled={isUploading}
            >
              <SelectTrigger size="sm" id="retention" className="w-fit min-w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {RETENTION_OPTIONS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {RETENTION_LABELS[option]}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        </CardContent>
        <CardFooter className="flex flex-col gap-3">
          <UploadButton
            className="w-full"
            disabled={entries.length === 0}
            phase={uploadUi.phase}
            progress={uploadUi.progress}
            label={uploadUi.label}
            onClick={() => void onShare()}
          />
        </CardFooter>
      </Card>
    </div>
  )
}
