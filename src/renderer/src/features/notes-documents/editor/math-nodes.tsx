import { useEffect, useMemo, useRef, useState } from 'react'
import { Node, mergeAttributes } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import { cn } from '@/lib/utils'

/** Renders LaTeX to HTML. Errors are shown inline by KaTeX instead of throwing, so a typo never breaks the editor. */
export function renderLatex(latex: string, displayMode: boolean): string {
  return katex.renderToString(latex.trim() || '\\phantom{x}', { throwOnError: false, displayMode, output: 'html' })
}

/** Inline and block math share this view: rendered formula, click to open the LaTeX source editor. */
function MathView({ node, updateAttributes, selected, editor }: ReactNodeViewProps) {
  const display = node.type.name === 'blockMath'
  const latex = String(node.attrs.latex ?? '')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(latex)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const html = useMemo(() => renderLatex(latex, display), [latex, display])
  const preview = useMemo(() => (editing && draft !== latex ? renderLatex(draft, display) : null), [editing, draft, latex, display])

  useEffect(() => {
    if (editing) {
      setDraft(latex)
      const element = textareaRef.current
      element?.focus()
      element?.setSelectionRange(element.value.length, element.value.length)
    }
  }, [editing, latex])

  const commit = () => {
    if (draft !== latex) updateAttributes({ latex: draft })
    setEditing(false)
  }

  return (
    <NodeViewWrapper as={display ? 'div' : 'span'} className={cn('math-node', display ? 'math-block' : 'math-inline', selected && 'math-selected')}>
      <span
        className="math-render"
        role="button"
        tabIndex={-1}
        title="Click to edit the formula"
        onClick={() => editor.isEditable && setEditing(true)}
        dangerouslySetInnerHTML={{ __html: preview ?? html }}
      />
      {editing && (
        <span className="math-popover" contentEditable={false}>
          <textarea
            ref={textareaRef}
            value={draft}
            rows={display ? 3 : 1}
            spellCheck={false}
            aria-label="LaTeX source"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              event.stopPropagation()
              if (event.key === 'Escape') {
                event.preventDefault()
                setDraft(latex)
                setEditing(false)
                editor.commands.focus()
              } else if (event.key === 'Enter' && (!display || event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                commit()
                editor.commands.focus()
              }
            }}
          />
          <span className="math-popover-hint">LaTeX · {display ? 'Ctrl+Enter' : 'Enter'} to apply · Esc to cancel</span>
        </span>
      )}
    </NodeViewWrapper>
  )
}

const latexAttribute = {
  latex: {
    default: '',
    parseHTML: (element: HTMLElement) => element.getAttribute('data-latex') ?? element.textContent ?? '',
    renderHTML: (attributes: Record<string, unknown>) => ({ 'data-latex': String(attributes.latex ?? '') })
  }
}

// Inline: `$…$` on one line, no space right after the opening or before the closing `$`, closing `$` not followed by a digit.
const INLINE_MATH = /^\$(?!\s)((?:\\.|[^$\n\\])+?)(?<!\s)\$(?!\d)/
// Block: `$$` at the start of a line, content up to the next `$$` at a line end.
const BLOCK_MATH = /^ {0,3}\$\$[ \t]*\n?([\s\S]*?)\n?[ \t]*\$\$[ \t]*(?:\n|$)/

export const InlineMath = Node.create({
  name: 'inlineMath',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => latexAttribute,
  parseHTML: () => [{ tag: 'span[data-inline-math]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { 'data-inline-math': '' }), String(HTMLAttributes['data-latex'] ?? '')],
  addNodeView: () => ReactNodeViewRenderer(MathView),
  markdownTokenName: 'inlineMath',
  markdownTokenizer: {
    name: 'inlineMath',
    level: 'inline',
    start: (src) => src.indexOf('$'),
    tokenize(src) {
      if (src.startsWith('$$')) {
        const block = /^\$\$([^\n$]+?)\$\$/.exec(src)
        return block ? { type: 'inlineMath', raw: block[0], latex: block[1].trim() } : undefined
      }
      const match = INLINE_MATH.exec(src)
      return match ? { type: 'inlineMath', raw: match[0], latex: match[1] } : undefined
    }
  },
  parseMarkdown: (token, helpers) => helpers.createNode('inlineMath', { latex: String(token.latex ?? '') }),
  renderMarkdown: (node) => `$${String(node.attrs?.latex ?? '')}$`
})

export const BlockMath = Node.create({
  name: 'blockMath',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => latexAttribute,
  parseHTML: () => [{ tag: 'div[data-block-math]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-block-math': '' }), String(HTMLAttributes['data-latex'] ?? '')],
  addNodeView: () => ReactNodeViewRenderer(MathView),
  markdownTokenName: 'blockMath',
  markdownTokenizer: {
    name: 'blockMath',
    level: 'block',
    start: (src) => src.search(/^ {0,3}\$\$/m),
    tokenize(src) {
      const match = BLOCK_MATH.exec(src)
      return match ? { type: 'blockMath', raw: match[0], latex: match[1].trim() } : undefined
    }
  },
  parseMarkdown: (token, helpers) => helpers.createNode('blockMath', { latex: String(token.latex ?? '') }),
  renderMarkdown: (node) => `$$\n${String(node.attrs?.latex ?? '')}\n$$`
})
