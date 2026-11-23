import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'

export interface FindMatch {
  from: number
  to: number
}

export interface FindState {
  query: string
  matches: FindMatch[]
  index: number
}

export const findKey = new PluginKey<FindState>('find')

/** Case-insensitive matches of `query` inside each text block; a match may span marks but not inline nodes. */
function findMatches(doc: ProseMirrorNode, query: string): FindMatch[] {
  const needle = query.toLowerCase()
  if (!needle) return []
  const matches: FindMatch[] = []
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true
    const segments: { text: string; pos: number }[] = []
    node.forEach((child, offset) => {
      if (child.isText && child.text) segments.push({ text: child.text, pos: position + 1 + offset })
    })
    // Join adjacent text runs so a match can cross a bold/italic boundary.
    const runs: { text: string; starts: number[] }[] = []
    for (const segment of segments) {
      const last = runs[runs.length - 1]
      if (last && last.starts[last.starts.length - 1] + 1 === segment.pos) {
        last.text += segment.text
        for (let i = 0; i < segment.text.length; i++) last.starts.push(segment.pos + i)
      } else {
        runs.push({ text: segment.text, starts: Array.from({ length: segment.text.length }, (_, i) => segment.pos + i) })
      }
    }
    for (const run of runs) {
      const haystack = run.text.toLowerCase()
      let at = haystack.indexOf(needle)
      while (at !== -1) {
        matches.push({ from: run.starts[at], to: run.starts[at + needle.length - 1] + 1 })
        at = haystack.indexOf(needle, at + needle.length)
      }
    }
    return false
  })
  return matches
}

const decorate = (doc: ProseMirrorNode, state: FindState): DecorationSet =>
  DecorationSet.create(
    doc,
    state.matches.map((match, index) => Decoration.inline(match.from, match.to, { class: index === state.index ? 'find-match find-match-current' : 'find-match' }))
  )

/** Highlights every occurrence of the search query; the current one is emphasised. */
export const Find = Extension.create({
  name: 'find',
  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: findKey,
        state: {
          init: () => ({ query: '', matches: [], index: 0 }),
          apply(transaction, previous) {
            const meta = transaction.getMeta(findKey) as Partial<FindState> | undefined
            if (!meta && !transaction.docChanged) return previous
            const query = meta?.query ?? previous.query
            const matches = query ? findMatches(transaction.doc, query) : []
            const requested = meta?.index ?? (meta?.query !== undefined && meta.query !== previous.query ? 0 : previous.index)
            const index = matches.length ? Math.max(0, Math.min(requested, matches.length - 1)) : 0
            return { query, matches, index }
          }
        },
        props: {
          decorations(state) {
            const current = this.getState(state)
            return current && current.matches.length ? decorate(state.doc, current) : null
          }
        }
      })
    ]
  }
})

export const getFindState = (editor: Editor): FindState => findKey.getState(editor.state) ?? { query: '', matches: [], index: 0 }

export function setFindQuery(editor: Editor, query: string): void {
  editor.view.dispatch(editor.state.tr.setMeta(findKey, { query }))
}

/** Moves to the next (1) or previous (-1) match, selecting it and scrolling it into view. */
export function stepFind(editor: Editor, direction: 1 | -1): void {
  const current = getFindState(editor)
  if (!current.matches.length) return
  const index = (current.index + direction + current.matches.length) % current.matches.length
  const match = current.matches[index]
  editor.view.dispatch(editor.state.tr.setMeta(findKey, { index }).setSelection(TextSelection.create(editor.state.doc, match.from, match.to)).scrollIntoView())
}
