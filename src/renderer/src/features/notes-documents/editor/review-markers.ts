import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'

const MARKER = /\[\[(?:unclear|review):[^\]]*\]\]/g

function markerDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = []
  doc.descendants((node, position) => {
    if (!node.isText || !node.text) return
    for (const match of node.text.matchAll(MARKER)) {
      const from = position + (match.index ?? 0)
      decorations.push(Decoration.inline(from, from + match[0].length, { class: 'review-marker' }))
    }
  })
  return DecorationSet.create(doc, decorations)
}

/** Highlights the passages the AI flagged as uncertain so they are easy to find and correct. */
export const ReviewMarkers = Extension.create({
  name: 'reviewMarkers',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('reviewMarkers'),
        state: {
          init: (_config, state) => markerDecorations(state.doc),
          apply: (transaction, previous) => (transaction.docChanged ? markerDecorations(transaction.doc) : previous)
        },
        props: {
          decorations(state) {
            return this.getState(state)
          }
        }
      })
    ]
  }
})

/** The Markdown serialiser escapes square brackets; markers must stay intact for the export and the review counters. */
export const restoreMarkers = (markdown: string): string =>
  markdown
    .replace(/\\\[\\\[((?:unclear|review):[^\n]*?)\\\]\\\]/g, (_match, inner: string) => `[[${inner.replace(/\\([[\]_*])/g, '$1')}]]`)
    .replace(/\s+$/, '')
