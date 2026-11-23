import { Download, ExternalLink, Eye, MoreHorizontal, Save } from 'lucide-react'
import { toast } from 'sonner'
import type { DocumentVersion } from '@shared/types'
import { api, notifyError } from '@/lib/api'
import { cn, formatBytes, formatDateTime, plural } from '@/lib/utils'
import { Badge, Button, Skeleton } from '@/components/ui/primitives'
import { Menu, MenuItem } from '@/components/ui/overlays'

export const openVersion = (version: DocumentVersion) => api('notes.openVersion', { versionId: version.id }).catch(notifyError)

export async function exportVersion(version: DocumentVersion, chooseLocation: boolean): Promise<void> {
  try {
    const entry = await api('notes.exportVersion', { versionId: version.id, chooseLocation })
    if (!entry) return
    toast.success(chooseLocation ? 'Copy saved' : `${version.format === 'pdf' ? 'PDF' : 'Word document'} exported`, {
      description: entry.path,
      action: { label: 'Show in folder', onClick: () => void api('exports.reveal', { id: entry.id }).catch(notifyError) }
    })
  } catch (error) {
    notifyError(error)
  }
}

export const FormatBadge = ({ format }: { format: DocumentVersion['format'] }) => <Badge tone={format === 'pdf' ? 'primary' : 'success'}>{format === 'pdf' ? 'PDF' : 'DOCX'}</Badge>

/** Generated versions, newest first. Each generation creates a new version; earlier ones are never overwritten. */
export function VersionList({ versions, activeId, loading, onShow }: { versions: DocumentVersion[]; activeId: string | null; loading: boolean; onShow: (version: DocumentVersion) => void }) {
  if (loading) return <Skeleton className="h-16 w-full" />
  if (versions.length === 0) {
    return <p className="rounded-lg border border-dashed border-input px-3 py-3 text-xs text-muted-foreground">No document has been generated yet. Each generation creates a new version; earlier versions are never overwritten.</p>
  }
  return (
    <ul className="space-y-2">
      {versions.map((version) => {
        const active = version.id === activeId
        return (
          <li key={version.id} className={cn('rounded-lg border bg-card px-3 py-2.5', active ? 'border-primary' : 'border-border')}>
            <div className="flex items-center gap-2">
              <Badge>v{version.versionNumber}</Badge>
              <FormatBadge format={version.format} />
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{formatDateTime(version.createdAt)}</span>
              <Button size="icon-sm" variant={active ? 'subtle' : 'ghost'} aria-label={`Show version ${version.versionNumber}`} onClick={() => onShow(version)}>
                <Eye />
              </Button>
              <Menu
                trigger={
                  <Button size="icon-sm" variant="ghost" aria-label="Version actions">
                    <MoreHorizontal />
                  </Button>
                }
              >
                <MenuItem onSelect={() => void openVersion(version)}>
                  <ExternalLink /> {version.format === 'pdf' ? 'Open PDF' : 'Open in Word'}
                </MenuItem>
                <MenuItem onSelect={() => void exportVersion(version, false)}>
                  <Download /> Export to the exports folder
                </MenuItem>
                <MenuItem onSelect={() => void exportVersion(version, true)}>
                  <Save /> Save a copy…
                </MenuItem>
              </Menu>
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {plural(version.pageCount, 'source page')} · {formatBytes(version.size)} · {version.settings.theme} · {version.settings.font} {version.settings.fontSize} pt · {version.settings.pageSize}
              {version.settings.coverPage ? ' · cover' : ''}
            </p>
          </li>
        )
      })}
    </ul>
  )
}
