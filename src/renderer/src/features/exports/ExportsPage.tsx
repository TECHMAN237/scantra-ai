import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import {
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FileType,
  FileWarning,
  FolderOpen,
  MoreHorizontal,
  RefreshCw,
  Table2,
  Trash2,
  type LucideIcon
} from 'lucide-react'
import type { ExportEntry, ExportType } from '@shared/types'
import { api, errorMessage, notifyError } from '@/lib/api'
import { formatBytes, formatDateTime, plural } from '@/lib/utils'
import { Badge, Button, Card, EmptyState, ErrorState, Page, Skeleton, type BadgeTone } from '@/components/ui/primitives'
import { ConfirmDialog, Menu, MenuItem, MenuSeparator, Tooltip } from '@/components/ui/overlays'

const TYPE_BADGES: Record<ExportType, { label: string; tone: BadgeTone; icon: LucideIcon }> = {
  csv: { label: 'CSV', tone: 'neutral', icon: Table2 },
  xlsx: { label: 'XLSX', tone: 'success', icon: FileSpreadsheet },
  pdf: { label: 'PDF', tone: 'primary', icon: FileText },
  docx: { label: 'Word', tone: 'primary', icon: FileType }
}

/** Shortens a long path by removing its middle, keeping the drive and the file name visible. */
function truncateMiddle(text: string, max = 64): string {
  if (text.length <= max) return text
  const head = Math.ceil((max - 1) / 2)
  const tail = Math.floor((max - 1) / 2)
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`
}

const TH = 'px-3 py-2.5 text-left text-xs font-medium text-muted-foreground'

function ExportRow({ entry, onDelete }: { entry: ExportEntry; onDelete: (entry: ExportEntry) => void }) {
  const [busy, setBusy] = useState(false)
  const type = TYPE_BADGES[entry.type]
  const TypeIcon = type.icon

  const open = () => api('exports.open', { id: entry.id }).catch(notifyError)
  const reveal = () => api('exports.reveal', { id: entry.id }).catch(notifyError)
  const again = async () => {
    setBusy(true)
    try {
      const created = await api('exports.again', { id: entry.id })
      toast.success('Export created', { description: created.name })
    } catch (error) {
      notifyError(error, 'The export could not be created again')
    } finally {
      setBusy(false)
    }
  }

  return (
    <tr className="border-b border-border last:border-b-0 hover:bg-muted/40">
      <td className="py-2.5 pr-3 pl-5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-foreground" title={entry.name}>
            {entry.name}
          </span>
          <Badge tone={type.tone}>
            <TypeIcon />
            {type.label}
          </Badge>
          {!entry.exists && (
            <Badge tone="warning">
              <FileWarning />
              File missing
            </Badge>
          )}
        </div>
        <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" title={entry.path}>
          {truncateMiddle(entry.path)}
        </div>
      </td>
      <td className="truncate px-3 py-2.5">
        <Link to={`/${entry.module}/${entry.sourceId}`} className="text-foreground hover:text-primary hover:underline" title={entry.sourceLabel}>
          {entry.sourceLabel}
        </Link>
      </td>
      <td className="truncate px-3 py-2.5 text-muted-foreground">{formatDateTime(entry.createdAt)}</td>
      <td className="px-3 py-2.5 text-muted-foreground tabular-nums">{entry.exists ? formatBytes(entry.size) : '—'}</td>
      <td className="py-1.5 pr-3">
        <div className="flex items-center justify-end gap-0.5">
          <Tooltip label={entry.exists ? 'Open' : 'The file is missing'}>
            <span>
              <Button variant="ghost" size="icon-sm" aria-label={`Open ${entry.name}`} disabled={!entry.exists} onClick={() => void open()}>
                <ExternalLink />
              </Button>
            </span>
          </Tooltip>
          <Tooltip label={entry.exists ? 'Reveal in folder' : 'The file is missing'}>
            <span>
              <Button variant="ghost" size="icon-sm" aria-label={`Reveal ${entry.name} in folder`} disabled={!entry.exists} onClick={() => void reveal()}>
                <FolderOpen />
              </Button>
            </span>
          </Tooltip>
          <Menu
            trigger={
              <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${entry.name}`} loading={busy}>
                {!busy && <MoreHorizontal />}
              </Button>
            }
          >
            <MenuItem onSelect={() => void again()}>
              <RefreshCw />
              Export again
            </MenuItem>
            <MenuSeparator />
            <MenuItem destructive onSelect={() => onDelete(entry)}>
              <Trash2 />
              Delete
            </MenuItem>
          </Menu>
        </div>
      </td>
    </tr>
  )
}

export function ExportsPage() {
  const query = useQuery({ queryKey: ['exports', 'list'], queryFn: () => api('exports.list') })
  const [deleting, setDeleting] = useState<ExportEntry | null>(null)
  // Keeps the dialog text stable while it animates out.
  const [lastDeleting, setLastDeleting] = useState<ExportEntry | null>(null)
  const entries = query.data ?? []

  const askDelete = (entry: ExportEntry) => {
    setLastDeleting(entry)
    setDeleting(entry)
  }

  return (
    <Page
      title="Exports"
      description={entries.length > 0 ? `${plural(entries.length, 'exported file')} created by Scantra AI.` : 'Files created by Scantra AI.'}
    >
      <div className="mx-auto max-w-6xl">
        {query.isLoading ? (
          <Skeleton className="h-72 rounded-xl" />
        ) : query.error ? (
          <div className="-m-6">
            <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
          </div>
        ) : entries.length === 0 ? (
          <Card>
            <EmptyState
              icon={Download}
              title="No exports yet"
              description="Exports appear here when you export a generated PDF or Word document from a notes document, or export the records of a data extraction project as CSV or Excel."
            />
          </Card>
        ) : (
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[690px] table-fixed border-collapse text-[13px]">
                <colgroup>
                  <col />
                  <col className="w-[168px]" />
                  <col className="w-[136px]" />
                  <col className="w-[76px]" />
                  <col className="w-[108px]" />
                </colgroup>
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <th className={`${TH} pl-5`}>File and location</th>
                    <th className={TH}>Source project</th>
                    <th className={TH}>Created</th>
                    <th className={TH}>Size</th>
                    <th className={TH}>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <ExportRow key={entry.id} entry={entry} onDelete={askDelete} />
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this export?"
        description={
          <>
            <span className="font-medium text-foreground">{lastDeleting?.name}</span> will be removed from this list and the file itself will be
            deleted from your computer. The source project is not affected. This cannot be undone.
          </>
        }
        onConfirm={() => (deleting ? api('exports.delete', { id: deleting.id }).catch(notifyError) : undefined)}
      />
    </Page>
  )
}
