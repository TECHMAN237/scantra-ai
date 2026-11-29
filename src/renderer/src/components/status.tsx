import { AlertTriangle, Check, CircleDashed, Clock, Loader2, X } from 'lucide-react'
import type { FieldStatus, JobKind, JobStage, JobStatus, PageStatus } from '@shared/types'
import { Badge, type BadgeTone } from './ui/primitives'

type Descriptor = { label: string; tone: BadgeTone; icon: typeof Check; spin?: boolean }

const ITEM_STATUS: Record<PageStatus, Descriptor> = {
  imported: { label: 'Not processed', tone: 'neutral', icon: CircleDashed },
  queued: { label: 'Queued', tone: 'primary', icon: Clock },
  processing: { label: 'Processing', tone: 'primary', icon: Loader2, spin: true },
  processed: { label: 'Processed', tone: 'success', icon: Check },
  failed: { label: 'Failed', tone: 'danger', icon: AlertTriangle }
}

const JOB_STATUS: Record<JobStatus, Descriptor> = {
  queued: { label: 'Queued', tone: 'primary', icon: Clock },
  processing: { label: 'Processing', tone: 'primary', icon: Loader2, spin: true },
  completed: { label: 'Completed', tone: 'success', icon: Check },
  failed: { label: 'Failed', tone: 'danger', icon: AlertTriangle },
  cancelled: { label: 'Cancelled', tone: 'neutral', icon: X }
}

const FIELD_STATUS: Record<FieldStatus, Descriptor> = {
  valid: { label: 'Valid', tone: 'success', icon: Check },
  needs_review: { label: 'Needs review', tone: 'warning', icon: AlertTriangle },
  missing: { label: 'Missing', tone: 'warning', icon: CircleDashed },
  invalid: { label: 'Invalid', tone: 'danger', icon: X }
}

/** What a processing task does, as shown in the history and in the notes pipeline. */
export const JOB_KIND_LABELS: Record<JobKind, string> = {
  'analyze-page': 'Page analysis',
  'analyze-document': 'Document analysis',
  'extract-page': 'Page extraction',
  'suggest-gap': 'Gap suggestion',
  'generate-document': 'Final PDF',
  'transform-document': 'Document transformation',
  'extract-form': 'Form extraction'
}

/** Pipeline step of a running task. Step-based, never a fake percentage. */
export const JOB_STAGE_LABELS: Record<JobStage, string> = {
  queued: 'Queued',
  preparing: 'Preparing',
  analyzing_page: 'Analysing page',
  reconstructing_order: 'Reconstructing order',
  detecting_gaps: 'Detecting gaps',
  extracting: 'Extracting',
  structuring: 'Structuring',
  validating: 'Validating',
  rendering: 'Building the PDF',
  reading: 'Reading and reconstructing',
  verifying: 'Verifying exercises',
  waiting_quota: 'Waiting for the AI quota, resumes automatically',
  completed: 'Completed',
  failed: 'Failed'
}

export const jobKindLabel = (kind: JobKind): string => JOB_KIND_LABELS[kind]
export const stageLabel = (stage: JobStage): string => JOB_STAGE_LABELS[stage]

function StatusBadge({ descriptor }: { descriptor: Descriptor }) {
  const Icon = descriptor.icon
  return (
    <Badge tone={descriptor.tone}>
      <Icon className={descriptor.spin ? 'animate-spin' : undefined} />
      {descriptor.label}
    </Badge>
  )
}

/** Status of a notes page or an extraction form (they share the same lifecycle). */
export const ItemStatusBadge = ({ status }: { status: PageStatus }) => <StatusBadge descriptor={ITEM_STATUS[status]} />
export const JobStatusBadge = ({ status }: { status: JobStatus }) => <StatusBadge descriptor={JOB_STATUS[status]} />
export const FieldStatusBadge = ({ status }: { status: FieldStatus }) => <StatusBadge descriptor={FIELD_STATUS[status]} />
export const JobKindBadge = ({ kind }: { kind: JobKind }) => <Badge tone="neutral">{JOB_KIND_LABELS[kind]}</Badge>

export const fieldStatusLabel = (status: FieldStatus): string => FIELD_STATUS[status].label
