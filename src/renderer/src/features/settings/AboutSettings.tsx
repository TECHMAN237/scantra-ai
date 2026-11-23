import { useQuery } from '@tanstack/react-query'
import { ScanLine } from 'lucide-react'
import { api, errorMessage } from '@/lib/api'
import { Badge, Card, ErrorState, Skeleton } from '@/components/ui/primitives'

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 border-t border-border px-5 py-2.5 text-[13px]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-mono text-xs text-foreground select-text">{value}</dd>
    </div>
  )
}

export function AboutSettings() {
  const query = useQuery({ queryKey: ['settings', 'about'], queryFn: () => api('app.info') })

  if (query.isLoading) return <Skeleton className="h-72 rounded-xl" />
  if (query.error || !query.data) {
    return (
      <div className="-m-6">
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </div>
    )
  }

  const info = query.data

  return (
    <Card>
      <div className="flex items-start gap-4 px-5 py-5">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
          <ScanLine className="size-5.5" />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-foreground">{info.name}</h3>
            <Badge>Version {info.version}</Badge>
          </div>
          <p className="mt-1.5 max-w-xl text-[13px] text-muted-foreground">
            {info.name} transforms handwritten notes into clean, structured PDF documents and paper forms into structured datasets using multimodal
            AI. Your files stay on this computer, and processing runs with the AI provider and API key you choose.
          </p>
        </div>
      </div>
      <dl>
        <InfoRow label="Version" value={info.version} />
        <InfoRow label="Electron" value={info.electron} />
        <InfoRow label="Chromium" value={info.chrome} />
        <InfoRow label="Node.js" value={info.node} />
        <InfoRow label="Platform" value={info.platform} />
      </dl>
    </Card>
  )
}
