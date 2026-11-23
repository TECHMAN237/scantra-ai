import type { SchemaField } from '@shared/types'
import type { BuiltPrompt } from './notes-prompt'

export interface ExtractionPromptInput {
  projectName: string
  fields: SchemaField[]
  pageCount: number
  customInstructions: string
}

const SYSTEM = [
  'You are a careful data-entry assistant inside Scantra AI.',
  'You receive the photographed or scanned pages of one filled-in paper form and extract the answers into a fixed schema.',
  'Absolute rules:',
  '- Only report what is actually written or ticked on the form. Never guess a missing answer.',
  '- Use null when an answer is absent, blank or impossible to read.',
  '- Never add fields that are not in the schema.',
  '- If you are unsure about a value, still give your best reading and list the field identifier in "uncertain".'
].join('\n')

function describeField(field: SchemaField): string {
  const parts = [`- "${field.key}" — ${field.label}`]
  switch (field.type) {
    case 'text':
      parts.push('type: short text (string)')
      break
    case 'long_text':
      parts.push('type: long text (string, keep the full answer)')
      break
    case 'number':
      parts.push('type: number (JSON number, no unit, "." as decimal separator)')
      break
    case 'date':
      parts.push('type: date (string formatted YYYY-MM-DD)')
      break
    case 'boolean':
      parts.push('type: yes/no (true or false)')
      break
    case 'checkbox':
      parts.push('type: checkbox (true when ticked, false when clearly left empty)')
      break
    case 'single_choice':
      parts.push(`type: single choice (exactly one of: ${field.options.map((o) => `"${o}"`).join(', ')})`)
      break
    case 'multiple_choice':
      parts.push(`type: multiple choice (array containing any of: ${field.options.map((o) => `"${o}"`).join(', ')})`)
      break
  }
  if (field.required) parts.push('required')
  if (field.description.trim()) parts.push(`hint: ${field.description.trim()}`)
  return parts.join('; ')
}

export const EXTRACTION_OUTPUT_FORMAT = [
  'Return a single JSON object with exactly these properties:',
  '{',
  '  "values": { "<field identifier>": <value or null>, ... },',
  '  "uncertain": ["<field identifier>", ...],',
  '  "confidence": { "<field identifier>": <number between 0 and 1>, ... },',
  '  "notes": { "<field identifier>": "<short remark, only when useful>" }',
  '}',
  '"values" must contain every field identifier of the schema and no other key.',
  'For choice fields, use the option text exactly as listed in the schema.'
].join('\n')

export function buildExtractionPrompt(input: ExtractionPromptInput): BuiltPrompt {
  const custom = input.customInstructions.trim()
  const user = [
    `Project: "${input.projectName}"`,
    `The form has ${input.pageCount} page${input.pageCount === 1 ? '' : 's'}, provided in order.`,
    '',
    'Schema of the fields to extract:',
    ...input.fields.map(describeField),
    ...(custom ? ['', 'Additional instructions from the user:', custom] : [])
  ].join('\n')
  const operations = [
    {
      name: 'Structured extraction',
      instruction: `Read the form and fill the ${input.fields.length} schema field${input.fields.length === 1 ? '' : 's'}.`
    }
  ]
  const full = [user, '', 'Output format:', EXTRACTION_OUTPUT_FORMAT].join('\n')
  return { system: SYSTEM, operations, user, outputFormat: EXTRACTION_OUTPUT_FORMAT, full }
}
