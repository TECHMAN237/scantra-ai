import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { FileSpreadsheet, FileStack, FileText, Plus, Rows3, Search } from 'lucide-react'
import type { ExtractionProject, ExtractionRecord, FieldValue } from '@shared/types'
import { api, errorMessage, notifyError } from '@/lib/api'
import { plural } from '@/lib/utils'
import { Button, EmptyState, ErrorState, Input, Skeleton } from '@/components/ui/primitives'
import { ConfirmDialog, Select } from '@/components/ui/overlays'
import { RecordsTable } from './RecordsTable'
import { SourcePanel } from './SourcePanel'
import { recordsKey, useForms, useRecords } from './queries'
import { STATUS_FILTER_OPTIONS, countAttention, filterRecords, sortRecords, type SortState, type StatusFilter } from './recordsModel'

export function RecordsTab({ project }: { project: ExtractionProject }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const records = useRecords(project.id)
  const forms = useForms(project.id)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [sort, setSort] = useState<SortState | null>(null)
  const [sourceRecordId, setSourceRecordId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ExtractionRecord | null>(null)
  const [adding, setAdding] = useState(false)
  const [exporting, setExporting] = useState<'csv' | 'xlsx' | null>(null)
  const scrollToEnd = useRef(false)
  const scroller = useRef<HTMLDivElement>(null)

  const fields = project.fields
  const all = useMemo(() => records.data ?? [], [records.data])
  const numbers = useMemo(() => new Map(all.map((record, index) => [record.id, index + 1])), [all])
  const visible = useMemo(() => sortRecords(filterRecords(all, fields, search, filter), sort), [all, fields, search, filter, sort])
  const attention = useMemo(() => countAttention(all, fields), [all, fields])
  const filtered = search.trim() !== '' || filter !== 'all'

  const sourceRecord = sourceRecordId ? all.find((record) => record.id === sourceRecordId) : undefined
  const sourceForm = sourceRecord?.formDocumentId ? forms.data?.find((form) => form.id === sourceRecord.formDocumentId) : undefined

  useEffect(() => {
    if (!scrollToEnd.current) return
    scrollToEnd.current = false
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [visible])

  const replaceRecord = (updated: ExtractionRecord) =>
    queryClient.setQueryData<ExtractionRecord[]>(recordsKey(project.id), (previous) =>
      previous?.map((record) => (record.id === updated.id ? updated : record))
    )

  const saveValue = async (recordId: string, key: string, value: FieldValue) => {
    try {
      replaceRecord(await api('extraction.updateRecord', { recordId, values: { [key]: value } }))
    } catch (error) {
      notifyError(error, 'The value could not be saved')
    }
  }

  const confirmValue = async (recordId: string, key: string) => {
    try {
      replaceRecord(await api('extraction.updateRecord', { recordId, markReviewed: [key] }))
    } catch (error) {
      notifyError(error, 'The value could not be confirmed')
    }
  }

  const addRecord = async () => {
    setAdding(true)
    try {
      const created = await api('extraction.addRecord', { projectId: project.id })
      scrollToEnd.current = true
      queryClient.setQueryData<ExtractionRecord[]>(recordsKey(project.id), (previous) =>
        previous && !previous.some((record) => record.id === created.id) ? [...previous, created] : previous
      )
      // Make sure the new empty row is visible: it is appended at the end of the unfiltered, unsorted dataset.
      setSearch('')
      setFilter('all')
      setSort(null)
      toast.success('Empty record added at the end of the table')
    } catch (error) {
      notifyError(error, 'The record could not be added')
    } finally {
      setAdding(false)
    }
  }

  const exportDataset = async (format: 'csv' | 'xlsx') => {
    setExporting(format)
    try {
      const entry = await api('extraction.export', { projectId: project.id, format })
      toast.success(`${format === 'csv' ? 'CSV' : 'Excel'} export created`, {
        description: entry.name,
        action: { label: 'Show in folder', onClick: () => void api('exports.reveal', { id: entry.id }).catch(notifyError) }
      })
    } catch (error) {
      notifyError(error, 'The export failed')
    } finally {
      setExporting(null)
    }
  }

  const deleteRecord = async (record: ExtractionRecord) => {
    try {
      await api('extraction.deleteRecord', { recordId: record.id })
      if (sourceRecordId === record.id) setSourceRecordId(null)
    } catch (error) {
      notifyError(error, 'The record could not be deleted')
    }
  }

  const toggleSort = (key: string) =>
    setSort((current) => (current?.key === key ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' } : { key, direction: 'asc' }))

  const addButton = (
    <Button onClick={addRecord} loading={adding}>
      {!adding && <Plus />} Add record
    </Button>
  )

  if (records.isPending) {
    return (
      <div className="flex flex-col gap-2 px-7 py-5">
        <Skeleton className="h-9 w-full" />
        {[0, 1, 2, 3, 4].map((item) => (
          <Skeleton key={item} className="h-9 w-full" />
        ))}
      </div>
    )
  }
  if (records.isError) return <ErrorState message={errorMessage(records.error)} onRetry={() => void records.refetch()} />
  if (all.length === 0) {
    return (
      <EmptyState
        icon={Rows3}
        title="No records yet"
        description="Records appear here once forms have been extracted. Import and extract forms in the Forms tab, or add a record by hand."
        action={
          <>
            <Button variant="primary" onClick={() => navigate(`/extraction/${project.id}?tab=forms`)}>
              <FileStack /> Go to Forms
            </Button>
            {addButton}
          </>
        }
      />
    )
  }

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-7 py-2.5">
        <div className="relative w-56">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search any value"
            aria-label="Search records"
            className="pl-8"
          />
        </div>
        <Select value={filter} onValueChange={setFilter} options={STATUS_FILTER_OPTIONS} aria-label="Filter by status" className="w-40" />
        <span className="text-[13px] text-muted-foreground">
          {filtered ? `${visible.length} of ${plural(all.length, 'record')}` : plural(all.length, 'record')} ·{' '}
          <span className={attention > 0 ? 'font-medium text-warning' : undefined}>
            {attention === 0 ? 'no cell needs attention' : `${plural(attention, 'cell')} ${attention === 1 ? 'needs' : 'need'} attention`}
          </span>
        </span>
        <div className="ml-auto flex items-center gap-2">
          {addButton}
          <Button onClick={() => void exportDataset('csv')} loading={exporting === 'csv'} disabled={fields.length === 0 || exporting !== null}>
            {exporting !== 'csv' && <FileText />} CSV
          </Button>
          <Button onClick={() => void exportDataset('xlsx')} loading={exporting === 'xlsx'} disabled={fields.length === 0 || exporting !== null}>
            {exporting !== 'xlsx' && <FileSpreadsheet />} Excel
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div ref={scroller} className="min-w-0 flex-1 overflow-auto bg-card">
          {visible.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-6 py-14 text-center text-[13px] text-muted-foreground">
              <p>No record matches the search or the status filter.</p>
              <Button
                size="sm"
                onClick={() => {
                  setSearch('')
                  setFilter('all')
                }}
              >
                Clear search and filter
              </Button>
            </div>
          ) : (
            <RecordsTable
              fields={fields}
              records={visible}
              numbers={numbers}
              sort={sort}
              onSort={toggleSort}
              onSave={saveValue}
              onConfirm={confirmValue}
              activeSourceId={sourceRecordId}
              onViewSource={(record) => setSourceRecordId((current) => (current === record.id ? null : record.id))}
              onDelete={setDeleteTarget}
            />
          )}
        </div>
        {sourceRecord && (
          <SourcePanel
            recordNumber={numbers.get(sourceRecord.id)}
            form={sourceForm}
            loading={forms.isPending}
            onClose={() => setSourceRecordId(null)}
          />
        )}
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete this record?"
        description={
          deleteTarget && (
            <>
              Record {numbers.get(deleteTarget.id) ?? ''} and its values, including manual corrections, will be deleted.
              {deleteTarget.formDocumentId ? ' Its source form is kept and goes back to "Not processed".' : ''} This cannot be undone.
            </>
          )
        }
        confirmLabel="Delete record"
        onConfirm={() => (deleteTarget ? deleteRecord(deleteTarget) : undefined)}
      />
    </>
  )
}
