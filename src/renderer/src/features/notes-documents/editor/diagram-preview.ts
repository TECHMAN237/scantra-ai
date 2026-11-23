import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { sanitizeSvg, svgSize, withIntrinsicSize } from '@core/document/svg'

/**
 * Shows the drawing of every ```svg code block (a diagram redrawn by the AI) right under its source, as in the
 * exported PDF. The SVG is sanitised and displayed through an <img>, so it can never run code in the editor.
 */

const key = new PluginKey('diagram-preview')

/** Short fingerprint of the source (djb2): a changed drawing gets a new widget, an unchanged one is reused. */
const hash = (text: string): string => {
  let value = 5381
  for (let index = 0; index < text.length; index++) value = ((value << 5) + value + text.charCodeAt(index)) | 0
  return `${text.length}-${(value >>> 0).toString(36)}`
}

function preview(source: string): HTMLElement {
  const box = document.createElement('div')
  box.className = 'diagram-preview'
  box.contentEditable = 'false'
  const svg = sanitizeSvg(source)
  if (!svg) {
    box.classList.add('diagram-preview--invalid')
    box.textContent = 'This diagram cannot be drawn: its SVG is incomplete or uses unsupported elements. It prints as a “to review” note.'
    return box
  }
  const image = document.createElement('img')
  image.alt = 'Diagram preview'
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withIntrinsicSize(svg))}`
  image.style.width = `${Math.min(svgSize(svg).width, 640)}px`
  box.append(image)
  return box
}

function decorations(doc: ProseMirrorNode): DecorationSet {
  const widgets: Decoration[] = []
  doc.descendants((node, position) => {
    if (node.type.name !== 'codeBlock') return true
    if (String(node.attrs.language ?? '').toLowerCase() !== 'svg') return false
    const source = node.textContent
    // The key makes ProseMirror reuse the rendered preview while the source is unchanged.
    widgets.push(Decoration.widget(position + node.nodeSize, () => preview(source), { side: -1, key: `diagram:${hash(source)}` }))
    return false
  })
  return DecorationSet.create(doc, widgets)
}

export const DiagramPreview = Extension.create({
  name: 'diagramPreview',
  addProseMirrorPlugins: () => [
    new Plugin({
      key,
      state: {
        init: (_config, state) => decorations(state.doc),
        apply: (transaction, current) => (transaction.docChanged ? decorations(transaction.doc) : current)
      },
      props: { decorations: (state) => key.getState(state) as DecorationSet }
    })
  ]
})
