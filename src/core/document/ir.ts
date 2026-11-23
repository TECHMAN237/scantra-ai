import { Marked, type Token, type Tokens, type TokenizerAndRendererExtension } from 'marked'
import { CALLOUT_KINDS, type CalloutKind } from '@shared/constants'
import { sanitizeSvg } from './svg'

/**
 * Document intermediate representation.
 *
 * Content is stored as Markdown with three extensions the AI is instructed to use:
 *   - inline math `$…$` and display math `$$…$$` (LaTeX),
 *   - uncertainty markers `[[unclear: …]]` and `[[review: …]]`,
 *   - semantic blocks `:::definition Title` … `:::` (definition, theorem, example, proof, note, warning, margin, ai-suggestion),
 *   - figures redrawn by the AI as a fenced ```svg block (sanitised before use).
 * This parser turns that dialect into typed blocks so the PDF and Word renderers never treat everything as a paragraph.
 */

export type InlineNode =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: InlineNode[] }
  | { type: 'em'; children: InlineNode[] }
  | { type: 'code'; text: string }
  | { type: 'math'; latex: string }
  | { type: 'marker'; kind: 'unclear' | 'review'; text: string }
  | { type: 'br' }

export interface ListItem {
  children: BlockNode[]
  checked: boolean | null
}

export type BlockNode =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; children: InlineNode[] }
  | { type: 'paragraph'; children: InlineNode[] }
  | { type: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { type: 'math'; latex: string }
  | { type: 'code'; text: string; language: string | null }
  /** A figure redrawn by the AI (```svg block). `svg` is the sanitised drawing, null when it was unusable. */
  | { type: 'diagram'; svg: string | null; source: string }
  | { type: 'quote'; children: BlockNode[] }
  | { type: 'table'; header: InlineNode[][]; rows: InlineNode[][][]; align: ('left' | 'center' | 'right' | null)[] }
  | { type: 'callout'; kind: CalloutKind; title: string | null; children: BlockNode[] }
  | { type: 'rule' }

export interface DocumentIR {
  blocks: BlockNode[]
}

// ---------- marked extensions for the dialect ----------

const calloutStart = /^:::([a-z-]+)(?:[ \t]+([^\n]*))?[ \t]*\n/

/** `:::kind Optional title` … `:::` with nesting support. */
const callout: TokenizerAndRendererExtension = {
  name: 'callout',
  level: 'block',
  start: (src) => src.match(/^:::[a-z-]+/m)?.index ?? -1,
  tokenizer(src) {
    const open = calloutStart.exec(src)
    if (!open || !(CALLOUT_KINDS as readonly string[]).includes(open[1])) return undefined
    const lines = src.split('\n')
    let depth = 0
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index].trim()
      if (/^:::[a-z-]+/.test(line)) depth++
      else if (line === ':::') {
        depth--
        if (depth === 0) {
          const raw = lines.slice(0, index + 1).join('\n')
          const body = lines.slice(1, index).join('\n')
          const token = { type: 'callout', raw, kind: open[1], title: open[2]?.trim() || null, tokens: [] as Token[] }
          this.lexer.blockTokens(body, token.tokens)
          return token
        }
      }
    }
    // Unterminated block: treat the rest of the text as its body.
    const token = { type: 'callout', raw: src, kind: open[1], title: open[2]?.trim() || null, tokens: [] as Token[] }
    this.lexer.blockTokens(lines.slice(1).join('\n'), token.tokens)
    return token
  },
  renderer: () => ''
}

const displayMath: TokenizerAndRendererExtension = {
  name: 'displayMath',
  level: 'block',
  start: (src) => {
    const dollar = src.indexOf('$$')
    const bracket = src.indexOf('\\[')
    if (dollar === -1) return bracket
    if (bracket === -1) return dollar
    return Math.min(dollar, bracket)
  },
  tokenizer(src) {
    const match = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src) ?? /^\\\[([\s\S]+?)\\\][ \t]*(?:\n|$)/.exec(src)
    if (!match) return undefined
    return { type: 'displayMath', raw: match[0], latex: match[1].trim() }
  },
  renderer: () => ''
}

const inlineMath: TokenizerAndRendererExtension = {
  name: 'inlineMath',
  level: 'inline',
  start: (src) => {
    const dollar = src.search(/\$(?!\$)/)
    const paren = src.indexOf('\\(')
    if (dollar === -1) return paren
    if (paren === -1) return dollar
    return Math.min(dollar, paren)
  },
  tokenizer(src) {
    const match = /^\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?![0-9])/.exec(src) ?? /^\\\(((?:\\.|[^\\])+?)\\\)/.exec(src)
    if (!match) return undefined
    return { type: 'inlineMath', raw: match[0], latex: match[1].trim() }
  },
  renderer: () => ''
}

const marker: TokenizerAndRendererExtension = {
  name: 'marker',
  level: 'inline',
  start: (src) => src.indexOf('[['),
  tokenizer(src) {
    const match = /^\[\[(unclear|review):\s*([^\]]*)\]\]/.exec(src)
    if (!match) return undefined
    return { type: 'marker', raw: match[0], kind: match[1], text: match[2].trim() }
  },
  renderer: () => ''
}

const parser = new Marked({ gfm: true, breaks: false })
parser.use({ extensions: [callout, displayMath, inlineMath, marker] })

// ---------- token → IR conversion ----------

function inline(tokens: Token[] | undefined, fallback = ''): InlineNode[] {
  const out: InlineNode[] = []
  for (const token of tokens ?? []) {
    switch (token.type) {
      case 'strong':
        out.push({ type: 'strong', children: inline((token as Tokens.Strong).tokens) })
        break
      case 'em':
        out.push({ type: 'em', children: inline((token as Tokens.Em).tokens) })
        break
      case 'codespan':
        out.push({ type: 'code', text: (token as Tokens.Codespan).text })
        break
      case 'inlineMath':
        out.push({ type: 'math', latex: (token as unknown as { latex: string }).latex })
        break
      case 'marker': {
        const marked = token as unknown as { kind: 'unclear' | 'review'; text: string }
        out.push({ type: 'marker', kind: marked.kind, text: marked.text })
        break
      }
      case 'br':
        out.push({ type: 'br' })
        break
      case 'link':
        out.push(...inline((token as Tokens.Link).tokens, (token as Tokens.Link).text))
        break
      case 'image':
        out.push({ type: 'em', children: [{ type: 'text', text: `[Image: ${(token as Tokens.Image).text || 'untitled'}]` }] })
        break
      case 'del':
        out.push(...inline((token as Tokens.Del).tokens))
        break
      case 'escape':
        out.push({ type: 'text', text: (token as Tokens.Escape).text })
        break
      case 'html':
        out.push({ type: 'text', text: (token as Tokens.HTML).raw })
        break
      default: {
        const generic = token as Tokens.Text
        if (generic.tokens?.length) out.push(...inline(generic.tokens))
        else if (typeof generic.text === 'string') out.push({ type: 'text', text: unescapeEntities(generic.text) })
        else if (typeof token.raw === 'string') out.push({ type: 'text', text: token.raw })
      }
    }
  }
  if (!out.length && fallback) out.push({ type: 'text', text: fallback })
  return mergeText(out)
}

function unescapeEntities(text: string): string {
  return text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
}

function mergeText(nodes: InlineNode[]): InlineNode[] {
  const merged: InlineNode[] = []
  for (const node of nodes) {
    const last = merged[merged.length - 1]
    if (node.type === 'text' && last?.type === 'text') last.text += node.text
    else merged.push(node)
  }
  return merged
}

function blocks(tokens: Token[]): BlockNode[] {
  const out: BlockNode[] = []
  for (const token of tokens) {
    switch (token.type) {
      case 'heading': {
        const heading = token as Tokens.Heading
        out.push({ type: 'heading', level: Math.min(6, Math.max(1, heading.depth)) as BlockNode & { type: 'heading' } extends { level: infer L } ? L : never, children: inline(heading.tokens, heading.text) })
        break
      }
      case 'paragraph':
        out.push({ type: 'paragraph', children: inline((token as Tokens.Paragraph).tokens, (token as Tokens.Paragraph).text) })
        break
      case 'text': {
        // Loose text at block level (inside list items) behaves like a paragraph.
        const text = token as Tokens.Text
        out.push({ type: 'paragraph', children: inline(text.tokens, text.text) })
        break
      }
      case 'list': {
        const list = token as Tokens.List
        out.push({
          type: 'list',
          ordered: list.ordered,
          start: typeof list.start === 'number' ? list.start : 1,
          items: list.items.map((item) => ({ children: blocks(item.tokens), checked: item.task ? !!item.checked : null }))
        })
        break
      }
      case 'displayMath':
        out.push({ type: 'math', latex: (token as unknown as { latex: string }).latex })
        break
      case 'code': {
        const code = token as Tokens.Code
        if ((code.lang ?? '').trim().toLowerCase() === 'svg') out.push({ type: 'diagram', svg: sanitizeSvg(code.text), source: code.text })
        else out.push({ type: 'code', text: code.text, language: code.lang || null })
        break
      }
      case 'blockquote':
        out.push({ type: 'quote', children: blocks((token as Tokens.Blockquote).tokens) })
        break
      case 'table': {
        const table = token as Tokens.Table
        out.push({
          type: 'table',
          header: table.header.map((cell) => inline(cell.tokens, cell.text)),
          rows: table.rows.map((row) => row.map((cell) => inline(cell.tokens, cell.text))),
          align: table.align.map((value) => value ?? null)
        })
        break
      }
      case 'callout': {
        const box = token as unknown as { kind: CalloutKind; title: string | null; tokens: Token[] }
        out.push({ type: 'callout', kind: box.kind, title: box.title, children: blocks(box.tokens) })
        break
      }
      case 'hr':
        out.push({ type: 'rule' })
        break
      case 'space':
        break
      case 'html':
        if (token.raw.trim()) out.push({ type: 'paragraph', children: [{ type: 'text', text: token.raw.trim() }] })
        break
      default:
        if (typeof token.raw === 'string' && token.raw.trim()) {
          out.push({ type: 'paragraph', children: [{ type: 'text', text: token.raw.trim() }] })
        }
    }
  }
  return out
}

/** Parses the Markdown dialect into the document IR. Never throws on malformed input. */
export function parseDocument(markdown: string): DocumentIR {
  const normalized = markdown.replace(/\r\n?/g, '\n')
  return { blocks: blocks(parser.lexer(normalized)) }
}

/** Plain text of inline nodes (math as its LaTeX source). */
export function inlineText(nodes: InlineNode[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
        case 'code':
          return node.text
        case 'math':
          return node.latex
        case 'marker':
          return node.text
        case 'br':
          return '\n'
        default:
          return inlineText(node.children)
      }
    })
    .join('')
}

export function walkBlocks(nodes: BlockNode[], visit: (block: BlockNode) => void): void {
  for (const block of nodes) {
    visit(block)
    if (block.type === 'list') block.items.forEach((item) => walkBlocks(item.children, visit))
    else if (block.type === 'quote' || block.type === 'callout') walkBlocks(block.children, visit)
  }
}

export function walkInline(nodes: InlineNode[], visit: (node: InlineNode) => void): void {
  for (const node of nodes) {
    visit(node)
    if (node.type === 'strong' || node.type === 'em') walkInline(node.children, visit)
  }
}

/** Every inline run in the document, in reading order. */
export function collectInline(ir: DocumentIR): InlineNode[] {
  const out: InlineNode[] = []
  walkBlocks(ir.blocks, (block) => {
    if (block.type === 'heading' || block.type === 'paragraph') out.push(...block.children)
    else if (block.type === 'table') {
      block.header.forEach((cell) => out.push(...cell))
      block.rows.forEach((row) => row.forEach((cell) => out.push(...cell)))
    }
  })
  return out
}

/** The title of a document: its first level-1 heading, when present. */
export function firstHeading(ir: DocumentIR): string | null {
  const heading = ir.blocks.find((block) => block.type === 'heading' && block.level === 1)
  return heading && heading.type === 'heading' ? inlineText(heading.children).trim() || null : null
}
