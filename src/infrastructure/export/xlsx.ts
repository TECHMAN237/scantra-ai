import ExcelJS from 'exceljs'
import type { ExtractionRecord, SchemaField } from '@shared/types'
import { AppError } from '@shared/errors'

/** Builds an Excel workbook with one row per record. Columns use the questionnaire field labels and native cell types. */
export async function buildXlsx(
  projectName: string,
  fields: SchemaField[],
  records: Pick<ExtractionRecord, 'values'>[]
): Promise<Buffer> {
  try {
    const workbook = new ExcelJS.Workbook()
    workbook.creator = 'Scantra AI'
    workbook.created = new Date()
    const sheet = workbook.addWorksheet(projectName.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31) || 'Records', {
      views: [{ state: 'frozen', ySplit: 1 }]
    })
    sheet.columns = fields.map((field) => ({
      header: field.label,
      key: field.key,
      width: Math.min(48, Math.max(12, field.label.length + 4))
    }))
    sheet.getRow(1).font = { bold: true }
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDE9FE' } }

    for (const record of records) {
      const row: Record<string, string | number | Date | null> = {}
      for (const field of fields) {
        const value = record.values[field.key]
        if (value === null || value === undefined) row[field.key] = null
        else if (Array.isArray(value)) row[field.key] = value.join('; ')
        else if (typeof value === 'boolean') row[field.key] = value ? 'Yes' : 'No'
        else if (field.type === 'date' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
          row[field.key] = new Date(`${value}T00:00:00Z`)
        } else row[field.key] = value
      }
      sheet.addRow(row)
    }
    fields.forEach((field, index) => {
      if (field.type === 'date') sheet.getColumn(index + 1).numFmt = 'yyyy-mm-dd'
    })
    return Buffer.from(await workbook.xlsx.writeBuffer())
  } catch (error) {
    throw new AppError('EXPORT', undefined, String(error))
  }
}
