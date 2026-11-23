import { useEffect, useState, type ReactNode } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import { TableKit } from '@tiptap/extension-table'
import { EditorToolbar, FindBar } from './editor/EditorToolbar'
import { BlockMath, InlineMath } from './editor/math-nodes'
import { Callout } from './editor/callout-node'
import { Find, setFindQuery } from './editor/find-plugin'
import { DiagramPreview } from './editor/diagram-preview'
import { ReviewMarkers, restoreMarkers } from './editor/review-markers'

/**
 * Rich text editor whose content is stored as Markdown: headings, lists, tables, KaTeX math nodes and semantic
 * callout blocks round-trip through the Markdown the AI produces.
 * Mount it with a `key` per page: `initialContent` is only read when the editor is created.
 */
export function MarkdownEditor({
  initialContent,
  onChange,
  toolbarEnd,
  initialFind
}: {
  initialContent: string
  onChange: (markdown: string) => void
  toolbarEnd?: ReactNode
  /** Query to open the find bar with (from the document-wide search). */
  initialFind?: string | null
}) {
  const [findOpen, setFindOpen] = useState(!!initialFind)
  const [query, setQuery] = useState(initialFind ?? '')
  const editor = useEditor({
    extensions: [StarterKit, TableKit.configure({ table: { resizable: false } }), Markdown, ReviewMarkers, InlineMath, BlockMath, Callout, Find, DiagramPreview],
    content: initialContent,
    contentType: 'markdown',
    shouldRerenderOnTransaction: true,
    editorProps: { attributes: { class: 'prose-editor', spellcheck: 'true', 'aria-label': 'Transcribed content' } },
    onUpdate: ({ editor: instance }) => onChange(restoreMarkers(instance.getMarkdown()))
  })

  useEffect(() => {
    if (!editor) return
    if (!findOpen) setFindQuery(editor, '')
  }, [editor, findOpen])

  if (!editor) return null
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDownCapture={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
          event.preventDefault()
          setFindOpen(true)
        }
      }}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-1.5">
        <EditorToolbar editor={editor} findOpen={findOpen} onToggleFind={() => setFindOpen((value) => !value)} />
        <div className="ml-auto flex items-center gap-1">{toolbarEnd}</div>
      </div>
      {findOpen && (
        <div className="flex shrink-0 items-center border-b border-border bg-muted/40 px-3 py-1">
          <FindBar editor={editor} query={query} onQueryChange={setQuery} onClose={() => setFindOpen(false)} />
        </div>
      )}
      <div className="min-h-0 flex-1 cursor-text overflow-y-auto bg-card px-7 py-5" onClick={() => !editor.isFocused && editor.commands.focus()}>
        <EditorContent editor={editor} className="mx-auto h-full max-w-[720px]" />
      </div>
    </div>
  )
}
