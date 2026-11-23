import { Node, mergeAttributes } from '@tiptap/core'
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { AI_SUGGESTION_LABEL, CALLOUT_KINDS, MARGIN_NOTES_LABEL, type CalloutKind } from '@shared/constants'
import { cn } from '@/lib/utils'

export const CALLOUT_LABELS: Record<CalloutKind, string> = {
  definition: 'Definition',
  theorem: 'Theorem',
  example: 'Example',
  proof: 'Proof',
  note: 'Note',
  warning: 'Warning',
  margin: MARGIN_NOTES_LABEL,
  'ai-suggestion': AI_SUGGESTION_LABEL
}

const isKind = (value: string): value is CalloutKind => (CALLOUT_KINDS as readonly string[]).includes(value)
const asKind = (value: unknown): CalloutKind => (typeof value === 'string' && isKind(value) ? value : 'note')

/** Styled box with a kind label and an editable title; the body is regular editable content. */
function CalloutView({ node, updateAttributes, editor }: ReactNodeViewProps) {
  const kind = asKind(node.attrs.kind)
  const title = String(node.attrs.title ?? '')
  return (
    <NodeViewWrapper as="div" className={cn('callout', `callout--${kind}`)} data-kind={kind}>
      <div className="callout-header" contentEditable={false}>
        <select
          className="callout-kind"
          value={kind}
          aria-label="Block kind"
          disabled={!editor.isEditable}
          onChange={(event) => updateAttributes({ kind: event.target.value })}
          onMouseDown={(event) => event.stopPropagation()}
        >
          {CALLOUT_KINDS.map((item) => (
            <option key={item} value={item}>
              {CALLOUT_LABELS[item]}
            </option>
          ))}
        </select>
        <input
          className="callout-title"
          value={title}
          placeholder="Title (optional)"
          aria-label="Block title"
          disabled={!editor.isEditable}
          onChange={(event) => updateAttributes({ title: event.target.value })}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Enter' || event.key === 'Escape') {
              event.preventDefault()
              editor.commands.focus()
            }
          }}
        />
      </div>
      <NodeViewContent className="callout-body" />
    </NodeViewWrapper>
  )
}

const OPENING = /^:::(definition|theorem|example|proof|note|warning|margin|ai-suggestion)(?:[ \t]+([^\n]*?))?[ \t]*(?:\n|$)/

/**
 * Semantic block `:::kind Optional title … :::`. Nests paragraphs, lists and math; the Markdown round-trip keeps the
 * exact syntax the AI produces so the exported document renders the same boxes.
 */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes: () => ({
    kind: {
      default: 'note',
      parseHTML: (element: HTMLElement) => asKind(element.getAttribute('data-kind')),
      renderHTML: (attributes: Record<string, unknown>) => ({ 'data-kind': asKind(attributes.kind) })
    },
    title: {
      default: '',
      parseHTML: (element: HTMLElement) => element.getAttribute('data-title') ?? '',
      renderHTML: (attributes: Record<string, unknown>) => ({ 'data-title': String(attributes.title ?? '') })
    }
  }),
  parseHTML: () => [{ tag: 'div[data-callout]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-callout': '' }), 0],
  addNodeView: () => ReactNodeViewRenderer(CalloutView),
  markdownTokenName: 'callout',
  markdownTokenizer: {
    name: 'callout',
    level: 'block',
    start: (src) => src.search(/^:::(?:definition|theorem|example|proof|note|warning|margin|ai-suggestion)(?:\s|$)/m),
    tokenize(src, _tokens, lexer) {
      const opening = OPENING.exec(src)
      if (!opening) return undefined
      const lines = src.slice(opening[0].length).split('\n')
      const body: string[] = []
      let consumed = opening[0].length
      let depth = 1
      let closed = false
      for (const line of lines) {
        consumed += line.length + 1
        const trimmed = line.trim()
        if (/^:::[\w-]+/.test(trimmed)) depth++
        else if (trimmed === ':::') {
          depth--
          if (depth === 0) {
            closed = true
            break
          }
        }
        body.push(line)
      }
      if (!closed) return undefined
      const text = body.join('\n').trim()
      const tokens = text ? lexer.blockTokens(`${text}\n`) : []
      for (const token of tokens) {
        if (token.text && (!token.tokens || token.tokens.length === 0)) token.tokens = lexer.inlineTokens(token.text)
      }
      return { type: 'callout', raw: src.slice(0, Math.min(consumed, src.length)), kind: opening[1], title: (opening[2] ?? '').trim(), tokens }
    }
  },
  parseMarkdown: (token, helpers) => {
    const content = helpers.parseChildren(token.tokens ?? [])
    return helpers.createNode('callout', { kind: asKind(token.kind), title: String(token.title ?? '') }, content.length ? content : [helpers.createNode('paragraph')])
  },
  renderMarkdown: (node, helpers) => {
    const kind = asKind(node.attrs?.kind)
    const title = String(node.attrs?.title ?? '').trim()
    const body = helpers.renderChildren(node.content ?? [], '\n\n').trim()
    return `:::${kind}${title ? ` ${title}` : ''}\n${body}\n:::`
  }
})
