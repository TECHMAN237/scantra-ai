import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { FolderOpen, FolderSync } from 'lucide-react'
import { api, errorMessage, notifyError } from '@/lib/api'
import { formatBytes, plural } from '@/lib/utils'
import { Button, Card, CardHeader, ErrorState, Skeleton } from '@/components/ui/primitives'
import { ConfirmDialog } from '@/components/ui/overlays'

function PathRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-t border-border px-5 py-3">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-0.5 font-mono text-xs break-all text-foreground select-text">{value}</div>
    </div>
  )
}

export function StorageSettings() {
  const query = useQuery({ queryKey: ['settings', 'storage'], queryFn: () => api('storage.info') })
  const [confirmChange, setConfirmChange] = useState(false)

  if (query.isLoading) return <Skeleton className="h-72 rounded-xl" />
  if (query.error || !query.data) {
    return (
      <div className="-m-6">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    )
  }

  const info = query.data

  const changeLocation = async () => {
    try {
      const result = await api('storage.change')
      if (result.changed) toast.success('Storage location changed', { description: 'Scantra AI is restarting to use the new folder.' })
    } catch (error) {
      notifyError(error, 'The storage location could not be changed')
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Local storage"
          description="Everything Scantra AI keeps — imported scans, generated PDFs and the database — lives in one folder on this computer."
          action={
            <Button size="sm" className="shrink-0" onClick={() => void api('storage.open').catch(notifyError)}>
              <FolderOpen />
              Open folder
            </Button>
          }
        />
        <PathRow label="Storage folder" value={info.root} />
        <PathRow label="Database file" value={info.databasePath} />
        <div className="grid grid-cols-2 border-t border-border">
          <div className="px-5 py-3">
            <div className="text-xs font-medium text-muted-foreground">Space used</div>
            <div className="mt-0.5 text-base font-semibold text-foreground tabular-nums">{formatBytes(info.usageBytes)}</div>
          </div>
          <div className="border-l border-border px-5 py-3">
            <div className="text-xs font-medium text-muted-foreground">Files</div>
            <div className="mt-0.5 text-base font-semibold text-foreground tabular-nums">{plural(info.fileCount, 'file')}</div>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Storage location"
          description="Move your data to another folder, for example a drive with more free space. All data is copied to the new folder, the previous folder is kept as a backup, and Scantra AI restarts."
          action={
            <Button size="sm" className="shrink-0" onClick={() => setConfirmChange(true)}>
              <FolderSync />
              Change location…
            </Button>
          }
        />
        <div className="pb-1" />
      </Card>

      <ConfirmDialog
        open={confirmChange}
        onOpenChange={setConfirmChange}
        title="Change the storage location?"
        description="You will choose a new folder next. All your data is copied to it, the previous folder is kept untouched as a backup, and Scantra AI restarts to use the new location."
        confirmLabel="Choose folder…"
        destructive={false}
        onConfirm={changeLocation}
      />
    </div>
  )
}
