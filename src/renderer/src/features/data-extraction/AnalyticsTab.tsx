import { useMemo, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { BarChart3, FileStack } from 'lucide-react'
import type { ChoiceDistribution, ExtractionProject, ProjectAnalytics } from '@shared/types'
import { computeAnalytics } from '@core/extraction/analytics'
import { errorMessage } from '@/lib/api'
import { plural } from '@/lib/utils'
import { Button, Card, CardHeader, EmptyState, ErrorState, Skeleton } from '@/components/ui/primitives'
import { useRecords } from './queries'

const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const percent = (part: number, total: number): string => (total === 0 ? '0%' : `${Math.round((part / total) * 100)}%`)

function StatTile({ label, value, detail }: { label: string; value: string; detail: ReactNode }) {
  return (
    <Card className="px-5 py-4">
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-foreground tabular-nums">{value}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>
    </Card>
  )
}

/** One labelled horizontal bar: label, track with a single-hue fill, and the value written out. */
function BarRow({ label, fraction, value }: { label: string; fraction: number; value: string }) {
  const width = `${Math.max(0, Math.min(1, fraction)) * 100}%`
  return (
    <div className="grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)_7.5rem] items-center gap-3 text-[13px]">
      <span className="truncate text-foreground" title={label}>
        {label}
      </span>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width }} />
      </div>
      <span className="text-right whitespace-nowrap text-muted-foreground tabular-nums">{value}</span>
    </div>
  )
}

function DistributionCard({ distribution, recordCount }: { distribution: ChoiceDistribution; recordCount: number }) {
  return (
    <Card>
      <CardHeader
        title={distribution.label}
        description={`${distribution.answered} of ${plural(recordCount, 'record')} answered · percentages are shares of answered records`}
      />
      <div className="flex flex-col gap-2 px-5 pb-4">
        {distribution.counts.map((item) => (
          <BarRow
            key={item.option}
            label={item.option}
            fraction={distribution.answered === 0 ? 0 : item.count / distribution.answered}
            value={`${item.count} · ${percent(item.count, distribution.answered)}`}
          />
        ))}
      </div>
    </Card>
  )
}

function AnalyticsView({ analytics }: { analytics: ProjectAnalytics }) {
  const filled = analytics.completion.reduce((total, item) => total + item.filled, 0)
  const cells = analytics.completion.reduce((total, item) => total + item.total, 0)
  const { needs_review: review, missing, invalid } = analytics.statusCounts
  const attention = review + missing + invalid

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-3 gap-4">
        <StatTile label="Records" value={String(analytics.recordCount)} detail={`${plural(analytics.completion.length, 'field')} per record`} />
        <StatTile label="Overall completion" value={percent(filled, cells)} detail={`${filled} of ${plural(cells, 'cell')} filled`} />
        <StatTile
          label="Cells needing attention"
          value={String(attention)}
          detail={`${review} to review · ${missing} missing · ${invalid} invalid`}
        />
      </div>

      <Card>
        <CardHeader title="Completion per field" description="Share of records that have a value for each field." />
        <div className="flex flex-col gap-2 px-5 pb-4">
          {analytics.completion.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">The schema has no fields.</p>
          ) : (
            analytics.completion.map((item) => (
              <BarRow
                key={item.fieldKey}
                label={item.label}
                fraction={item.total === 0 ? 0 : item.filled / item.total}
                value={`${item.filled} / ${item.total} · ${percent(item.filled, item.total)}`}
              />
            ))
          )}
        </div>
      </Card>

      {analytics.distributions.length > 0 && (
        <div className="grid grid-cols-1 gap-4 min-[1320px]:grid-cols-2">
          {analytics.distributions.map((distribution) => (
            <DistributionCard key={distribution.fieldKey} distribution={distribution} recordCount={analytics.recordCount} />
          ))}
        </div>
      )}

      {analytics.numeric.length > 0 && (
        <Card className="overflow-hidden">
          <CardHeader title="Numeric fields" description="Computed from the records that hold a valid number." />
          <table className="w-full border-t border-border text-[13px]">
            <thead>
              <tr className="bg-muted text-xs font-medium text-muted-foreground">
                <th className="px-5 py-2 text-left font-medium">Field</th>
                <th className="px-3 py-2 text-right font-medium">Count</th>
                <th className="px-3 py-2 text-right font-medium">Mean</th>
                <th className="px-3 py-2 text-right font-medium">Min</th>
                <th className="px-5 py-2 text-right font-medium">Max</th>
              </tr>
            </thead>
            <tbody>
              {analytics.numeric.map((summary) => (
                <tr key={summary.fieldKey} className="border-t border-border">
                  <td className="px-5 py-2 text-foreground">{summary.label}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{summary.count}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{numberFormat.format(summary.mean)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{numberFormat.format(summary.min)}</td>
                  <td className="px-5 py-2 text-right tabular-nums">{numberFormat.format(summary.max)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  )
}

export function AnalyticsTab({ project }: { project: ExtractionProject }) {
  const navigate = useNavigate()
  const records = useRecords(project.id)
  const analytics = useMemo(() => (records.data ? computeAnalytics(project.fields, records.data) : null), [project.fields, records.data])

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-7 py-5">
      {records.isPending || !analytics ? (
        records.isError ? (
          <ErrorState message={errorMessage(records.error)} onRetry={() => void records.refetch()} />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-3 gap-4">
              {[0, 1, 2].map((item) => (
                <Skeleton key={item} className="h-24 rounded-xl" />
              ))}
            </div>
            <Skeleton className="h-56 rounded-xl" />
          </div>
        )
      ) : analytics.recordCount === 0 ? (
        <EmptyState
          icon={BarChart3}
          title="Nothing to analyse yet"
          description="Statistics are computed from the project's records. Extract forms or add records first."
          action={
            <Button variant="primary" onClick={() => navigate(`/extraction/${project.id}?tab=forms`)}>
              <FileStack /> Go to Forms
            </Button>
          }
        />
      ) : (
        <AnalyticsView analytics={analytics} />
      )}
    </div>
  )
}
