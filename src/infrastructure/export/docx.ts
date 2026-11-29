import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Math as WordMath,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableOfContents,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  convertMillimetersToTwip,
  type IParagraphOptions,
  type ParagraphChild
} from 'docx'
import type { PdfSettings } from '@shared/types'
import { CALLOUT_LABELS } from '@shared/constants'
import { AppError } from '@shared/errors'
import sharp from 'sharp'
import { walkBlocks, type BlockNode, type DocumentIR, type InlineNode } from '@core/document/ir'
import { svgSize, withIntrinsicSize } from '@core/document/svg'
import { latexToOmml } from './latex-omml'

interface RasterDiagram {
  data: Buffer
  /** Display size in pixels at 96 dpi. */
  width: number
  height: number
}

/**
 * Renders the document IR to an editable Word document: real heading and paragraph styles, numbered and
 * bulleted lists, tables, shaded callouts, page numbers, a running header and native (OMML) equations.
 */

export interface DocxMeta {
  title: string
  author: string
  date: string
}

const THEME_ACCENT: Record<PdfSettings['theme'], string> = {
  academic: '2B3A67',
  minimal: '111318',
  professional: '0F4C81',
  study: '6541F2'
}

const CALLOUT_TITLES: Record<string, string> = CALLOUT_LABELS

const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6]

class DocxRenderer {
  private orderedInstance = 0
  private equation = 0
  readonly children: (Paragraph | Table)[] = []

  constructor(
    private readonly settings: PdfSettings,
    private readonly diagrams: Map<string, RasterDiagram> = new Map()
  ) {}

  inline(nodes: InlineNode[], style: { bold?: boolean; italics?: boolean } = {}): ParagraphChild[] {
    const out: ParagraphChild[] = []
    for (const node of nodes) {
      switch (node.type) {
        case 'text':
          out.push(new TextRun({ text: node.text, ...style }))
          break
        case 'strong':
          out.push(...this.inline(node.children, { ...style, bold: true }))
          break
        case 'em':
          out.push(...this.inline(node.children, { ...style, italics: true }))
          break
        case 'code':
          out.push(new TextRun({ text: node.text, font: 'Consolas', shading: { type: ShadingType.CLEAR, fill: 'F2F2F6', color: 'auto' }, ...style }))
          break
        case 'math':
          out.push(new WordMath({ children: latexToOmml(node.latex) }))
          break
        case 'marker':
          out.push(
            node.kind === 'unclear'
              ? new TextRun({ text: `${node.text} [?]`, highlight: 'yellow', ...style })
              : new TextRun({ text: `[To review: ${node.text}]`, color: '9C2430', italics: true, ...style })
          )
          break
        case 'br':
          out.push(new TextRun({ break: 1 }))
          break
      }
    }
    return out
  }

  blocks(nodes: BlockNode[], context: { numbering?: { reference: string; level: number; instance?: number }; shade?: string; border?: string } = {}): void {
    for (const block of nodes) this.block(block, context)
  }

  private paragraph(options: IParagraphOptions, context: { shade?: string; border?: string }): Paragraph {
    return new Paragraph({
      ...options,
      ...(context.shade ? { shading: { type: ShadingType.CLEAR, fill: context.shade, color: 'auto' } } : {}),
      ...(context.border
        ? {
            border: {
              left: { style: BorderStyle.SINGLE, size: 24, color: context.border, space: 8 },
              ...(context.border === 'C81E2F' ? { top: { style: BorderStyle.DASHED, size: 8, color: context.border, space: 4 }, bottom: { style: BorderStyle.DASHED, size: 8, color: context.border, space: 4 } } : {})
            },
            indent: { left: convertMillimetersToTwip(3) }
          }
        : {})
    })
  }

  private block(block: BlockNode, context: { numbering?: { reference: string; level: number; instance?: number }; shade?: string; border?: string }): void {
    switch (block.type) {
      case 'heading':
        this.children.push(this.paragraph({ heading: HEADINGS[block.level - 1], children: this.inline(block.children) }, context))
        break
      case 'paragraph':
        this.children.push(this.paragraph({ children: this.inline(block.children), numbering: context.numbering, spacing: { after: 140 } }, context))
        break
      case 'list': {
        const level = Math.min(3, (context.numbering?.level ?? -1) + 1)
        const instance = block.ordered ? ++this.orderedInstance : undefined
        const reference = block.ordered ? 'numbered' : 'bullets'
        for (const item of block.items) {
          const numbering = { reference, level, instance }
          const first = item.children[0]
          if (first?.type === 'paragraph') {
            const prefix = item.checked === null ? [] : [new TextRun({ text: item.checked ? '☑ ' : '☐ ' })]
            this.children.push(this.paragraph({ children: [...prefix, ...this.inline(first.children)], numbering, spacing: { after: 60 } }, context))
            this.blocks(item.children.slice(1), { ...context, numbering })
          } else {
            this.blocks(item.children, { ...context, numbering })
          }
        }
        break
      }
      case 'math': {
        const children: ParagraphChild[] = [new WordMath({ children: latexToOmml(block.latex) })]
        if (this.settings.numberEquations) children.push(new TextRun({ text: `\t(${++this.equation})`, color: '6B6F80' }))
        this.children.push(this.paragraph({ children, alignment: AlignmentType.CENTER, spacing: { before: 120, after: 160 } }, context))
        break
      }
      case 'code':
        for (const line of block.text.split('\n')) {
          this.children.push(
            this.paragraph({ children: [new TextRun({ text: line || ' ', font: 'Consolas', size: 18 })], shading: { type: ShadingType.CLEAR, fill: 'F2F2F6', color: 'auto' }, spacing: { after: 0 } }, context)
          )
        }
        this.children.push(new Paragraph({ spacing: { after: 120 } }))
        break
      case 'quote':
        this.blocks(block.children, { ...context, border: 'C9CCD6' })
        break
      case 'table':
        this.children.push(this.table(block))
        this.children.push(new Paragraph({ spacing: { after: 120 } }))
        break
      case 'callout': {
        const ai = block.kind === 'ai-suggestion'
        const margin = block.kind === 'margin'
        const accent =
          ai ? 'C81E2F'
          : block.kind === 'warning' ? 'C2410C'
          : block.kind === 'example' || block.kind === 'correction' ? '2F7A4F'
          : block.kind === 'exercise' ? '1D5FA8'
          : block.kind === 'solution' ? '6B6F80'
          : margin ? 'B7791F'
          : THEME_ACCENT[this.settings.theme]
        const shade =
          ai ? 'FFF5F5'
          : block.kind === 'warning' ? 'FFF4EC'
          : margin ? 'FFFAEB'
          : block.kind === 'correction' ? 'EEF8F1'
          : block.kind === 'exercise' ? 'EEF4FC'
          : block.kind === 'proof' || block.kind === 'solution' ? undefined
          : 'F4F5F9'
        const label = CALLOUT_TITLES[block.kind] ?? block.kind
        // The margin summary title is written by the AI in the page language, so it replaces the English label.
        const title = !block.title ? label : margin ? block.title : `${label} — ${block.title}`
        this.children.push(this.paragraph({ children: [new TextRun({ text: title, bold: true, color: accent, allCaps: ai, size: ai ? 18 : undefined })], spacing: { before: 160, after: 80 }, keepNext: true }, { shade, border: accent }))
        this.blocks(block.children, { shade, border: accent })
        this.children.push(new Paragraph({ spacing: { after: 100 } }))
        break
      }
      case 'diagram': {
        const image = block.svg ? this.diagrams.get(block.svg) : undefined
        this.children.push(
          image
            ? this.paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 160, after: 80 }, children: [new ImageRun({ type: 'png', data: image.data, transformation: { width: image.width, height: image.height }, altText: { name: 'Diagram', description: 'Diagram redrawn from the source', title: 'Diagram' } })] }, context)
            : this.paragraph({ children: [new TextRun({ text: '[To review: a diagram from the source could not be redrawn]', color: '9C2430', italics: true })] }, context)
        )
        break
      }
      case 'rule':
        this.children.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'C9CCD6', space: 1 } }, spacing: { after: 200 } }))
        break
    }
  }

  private table(block: BlockNode & { type: 'table' }): Table {
    const columns = Math.max(1, block.header.length)
    const cell = (nodes: InlineNode[], header: boolean) =>
      new TableCell({
        children: [new Paragraph({ children: this.inline(nodes, header ? { bold: true } : {}) })],
        shading: header ? { type: ShadingType.CLEAR, fill: 'F1F1F6', color: 'auto' } : undefined,
        width: { size: Math.floor(100 / columns), type: WidthType.PERCENTAGE }
      })
    return new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({ tableHeader: true, children: block.header.map((nodes) => cell(nodes, true)) }),
        ...block.rows.map((row) => new TableRow({ children: Array.from({ length: columns }, (_, index) => cell(row[index] ?? [], false)) }))
      ]
    })
  }
}

/** Rasterises every redrawn diagram once (Word has no reliable native SVG support across versions). */
async function rasterizeDiagrams(ir: DocumentIR): Promise<Map<string, RasterDiagram>> {
  const images = new Map<string, RasterDiagram>()
  const sources: string[] = []
  walkBlocks(ir.blocks, (block) => {
    if (block.type === 'diagram' && block.svg && !sources.includes(block.svg)) sources.push(block.svg)
  })
  for (const svg of sources) {
    const size = svgSize(svg)
    // Printed at most 16 cm wide (≈ 605 px at 96 dpi), rendered at twice that for a sharp print.
    const width = Math.round(Math.min(size.width, 605))
    const height = Math.round((size.height * width) / size.width)
    try {
      const data = await sharp(Buffer.from(withIntrinsicSize(svg)), { density: 192, limitInputPixels: 40_000_000 })
        .resize({ width: width * 2 })
        .flatten({ background: '#ffffff' })
        .png()
        .toBuffer()
      images.set(svg, { data, width, height })
    } catch {
      // Left out of the map: the block prints as a "to review" note instead.
    }
  }
  return images
}

export async function buildDocx(ir: DocumentIR, settings: PdfSettings, meta: DocxMeta): Promise<Buffer> {
  try {
    const font = settings.font
    const renderer = new DocxRenderer(settings, await rasterizeDiagrams(ir))
    const accent = THEME_ACCENT[settings.theme]
    const body = settings.fontSize * 2 // half-points
    const cover: Paragraph[] = settings.coverPage
      ? [
          new Paragraph({ spacing: { before: 4800 } }),
          new Paragraph({ children: [new TextRun({ text: meta.title, bold: true, size: body * 2.6, color: accent })], alignment: AlignmentType.CENTER, spacing: { after: 300 } }),
          ...(meta.author ? [new Paragraph({ children: [new TextRun({ text: meta.author, size: body * 1.25 })], alignment: AlignmentType.CENTER, spacing: { after: 160 } })] : []),
          new Paragraph({ children: [new TextRun({ text: meta.date, color: '6B6F80' })], alignment: AlignmentType.CENTER }),
          new Paragraph({ children: [new PageBreak()] })
        ]
      : []
    renderer.blocks(ir.blocks)
    const margin = convertMillimetersToTwip(settings.marginMm)
    const page = settings.pageSize === 'Letter' ? { width: convertMillimetersToTwip(215.9), height: convertMillimetersToTwip(279.4) } : { width: convertMillimetersToTwip(210), height: convertMillimetersToTwip(297) }
    const landscape = settings.orientation === 'landscape'

    // Word's own table of contents field: filled with page numbers when the document is opened.
    const contents: (Paragraph | TableOfContents)[] = settings.tableOfContents
      ? [
          new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: 'Contents', bold: true, color: accent, size: body * 1.6 })] }),
          new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-3' }),
          new Paragraph({ children: [new PageBreak()] })
        ]
      : []

    const document = new Document({
      features: { updateFields: settings.tableOfContents },
      creator: 'Scantra AI',
      title: meta.title,
      description: 'Generated by Scantra AI',
      styles: {
        default: { document: { run: { font, size: body }, paragraph: { spacing: { line: 300 } } } },
        paragraphStyles: [
          { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: body * 1.85, bold: true, color: accent, font }, paragraph: { spacing: { before: 360, after: 160 }, keepNext: true, outlineLevel: 0 } },
          { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: body * 1.42, bold: true, color: accent, font }, paragraph: { spacing: { before: 300, after: 120 }, keepNext: true, outlineLevel: 1 } },
          { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: body * 1.17, bold: true, font }, paragraph: { spacing: { before: 240, after: 100 }, keepNext: true, outlineLevel: 2 } },
          { id: 'Heading4', name: 'Heading 4', basedOn: 'Normal', next: 'Normal', run: { size: body * 1.04, bold: true, italics: true, font }, paragraph: { spacing: { before: 200, after: 80 }, keepNext: true, outlineLevel: 3 } },
          { id: 'Heading5', name: 'Heading 5', basedOn: 'Normal', next: 'Normal', run: { size: body, bold: true, font }, paragraph: { spacing: { before: 160, after: 60 }, keepNext: true, outlineLevel: 4 } },
          { id: 'Heading6', name: 'Heading 6', basedOn: 'Normal', next: 'Normal', run: { size: body, bold: true, font }, paragraph: { spacing: { before: 160, after: 60 }, keepNext: true, outlineLevel: 5 } }
        ]
      },
      numbering: {
        config: [
          {
            reference: 'bullets',
            levels: ['•', '◦', '▪', '•'].map((text, level) => ({
              level,
              format: LevelFormat.BULLET,
              text,
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } }
            }))
          },
          {
            reference: 'numbered',
            levels: [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN, LevelFormat.DECIMAL].map((format, level) => ({
              level,
              format,
              text: `%${level + 1}.`,
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } }
            }))
          }
        ]
      },
      sections: [
        {
          properties: {
            page: {
              size: landscape ? { width: page.height, height: page.width, orientation: 'landscape' } : page,
              margin: { top: margin, right: margin, bottom: margin, left: margin, header: Math.round(margin * 0.45), footer: Math.round(margin * 0.45) }
            },
            titlePage: settings.coverPage
          },
          headers: settings.showHeader
            ? {
                default: new Header({
                  children: [
                    new Paragraph({
                      children: [new TextRun({ text: settings.headerText.trim() || meta.title, color: '6B6F80', size: 17 }), new TextRun({ text: `\t${meta.author}`, color: '6B6F80', size: 17 })],
                      tabStops: [{ type: 'right', position: page.width - margin * 2 }],
                      border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D3D9E2', space: 2 } }
                    })
                  ]
                }),
                ...(settings.coverPage ? { first: new Header({ children: [new Paragraph('')] }) } : {})
              }
            : undefined,
          footers: settings.pageNumbers
            ? {
                default: new Footer({
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [new TextRun({ children: [PageNumber.CURRENT, ' / ', PageNumber.TOTAL_PAGES], color: '6B6F80', size: 17 })]
                    })
                  ]
                }),
                ...(settings.coverPage ? { first: new Footer({ children: [new Paragraph('')] }) } : {})
              }
            : undefined,
          children: [...cover, ...contents, ...renderer.children]
        }
      ]
    })
    return await Packer.toBuffer(document)
  } catch (error) {
    throw new AppError('EXPORT', 'The Word document could not be generated. Review the document content and try again.', String(error))
  }
}
