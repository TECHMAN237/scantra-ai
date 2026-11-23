import { useEffect, useRef } from 'react'
import type { Editor } from '@tiptap/react'
import { Bold, ChevronDown, ChevronUp, Heading1, Heading2, Heading3, Italic, List, ListOrdered, Pilcrow, Redo2, Search, Sigma, SquareStack, Undo2, X, type LucideIcon } from 'lucide-react'
import { CALLOUT_KINDS } from '@shared/constants'
import { Button, Input } from '@/components/ui/primitives'
import { Menu, MenuItem, Tooltip } from '@/components/ui/overlays'
import { CALLOUT_LABELS } from './callout-node'
import { getFindState, setFindQuery, stepFind } from './find-plugin'

function ToolbarButton({ icon: Icon, label, active, disabled, onClick }: { icon: LucideIcon; label: string; active?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <Tooltip label={label}>
      <Button variant={active ? 'subtle' : 'ghost'} size="icon-sm" aria-label={label} aria-pressed={active} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={onClick}>
        <Icon />
      </Button>
    </Tooltip>
  )
}

const WRAPPABLE = CALLOUT_KINDS.filter((kind) => kind !== 'ai-suggestion')

export function EditorToolbar({ editor, findOpen, onToggleFind }: { editor: Editor; findOpen: boolean; onToggleFind: () => void }) {
  const chain = () => editor.chain().focus()
  return (
    <div className="flex flex-wrap items-center gap-0.5">
      <ToolbarButton icon={Undo2} label="Undo (Ctrl+Z)" disabled={!editor.can().undo()} onClick={() => chain().undo().run()} />
      <ToolbarButton icon={Redo2} label="Redo (Ctrl+Y)" disabled={!editor.can().redo()} onClick={() => chain().redo().run()} />
      <span className="mx-1 h-4 w-px bg-border" />
      <ToolbarButton icon={Heading1} label="Title" active={editor.isActive('heading', { level: 1 })} onClick={() => chain().toggleHeading({ level: 1 }).run()} />
      <ToolbarButton icon={Heading2} label="Section heading" active={editor.isActive('heading', { level: 2 })} onClick={() => chain().toggleHeading({ level: 2 }).run()} />
      <ToolbarButton icon={Heading3} label="Sub-heading" active={editor.isActive('heading', { level: 3 })} onClick={() => chain().toggleHeading({ level: 3 }).run()} />
      <ToolbarButton icon={Pilcrow} label="Paragraph" active={editor.isActive('paragraph')} onClick={() => chain().setParagraph().run()} />
      <span className="mx-1 h-4 w-px bg-border" />
      <ToolbarButton icon={Bold} label="Bold (Ctrl+B)" active={editor.isActive('bold')} onClick={() => chain().toggleBold().run()} />
      <ToolbarButton icon={Italic} label="Italic (Ctrl+I)" active={editor.isActive('italic')} onClick={() => chain().toggleItalic().run()} />
      <span className="mx-1 h-4 w-px bg-border" />
      <ToolbarButton icon={List} label="Bullet list" active={editor.isActive('bulletList')} onClick={() => chain().toggleBulletList().run()} />
      <ToolbarButton icon={ListOrdered} label="Numbered list" active={editor.isActive('orderedList')} onClick={() => chain().toggleOrderedList().run()} />
      <span className="mx-1 h-4 w-px bg-border" />
      <Menu
        align="start"
        trigger={
          <Button variant={editor.isActive('callout') ? 'subtle' : 'ghost'} size="sm" className="px-1.5" onMouseDown={(event) => event.preventDefault()}>
            <SquareStack /> Insert block <ChevronDown />
          </Button>
        }
      >
        {WRAPPABLE.map((kind) => (
          <MenuItem key={kind} onSelect={() => chain().wrapIn('callout', { kind, title: '' }).run()}>
            {CALLOUT_LABELS[kind]}
          </MenuItem>
        ))}
        {editor.isActive('callout') && <MenuItem onSelect={() => chain().lift('callout').run()}>Remove block (keep text)</MenuItem>}
      </Menu>
      <Tooltip label="Insert a displayed equation">
        <Button variant="ghost" size="sm" className="px-1.5" onMouseDown={(event) => event.preventDefault()} onClick={() => chain().insertContent({ type: 'blockMath', attrs: { latex: 'x^2' } }).run()}>
          <Sigma /> Equation
        </Button>
      </Tooltip>
      <span className="mx-1 h-4 w-px bg-border" />
      <ToolbarButton icon={Search} label="Find in this page (Ctrl+F)" active={findOpen} onClick={onToggleFind} />
    </div>
  )
}

/** Find bar: query, match count, previous/next. Lives in the editor toolbar; Ctrl+F opens it. */
export function FindBar({ editor, query, onQueryChange, onClose }: { editor: Editor; query: string; onQueryChange: (query: string) => void; onClose: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const state = getFindState(editor)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  useEffect(() => {
    if (state.query !== query) setFindQuery(editor, query)
  }, [editor, query, state.query])

  return (
    <div className="flex items-center gap-1 rounded-lg border border-border bg-card px-1.5 py-1">
      <Input
        ref={inputRef}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="Find in this page"
        aria-label="Find in this page"
        className="h-7 w-44 text-xs"
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            stepFind(editor, event.shiftKey ? -1 : 1)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
          }
        }}
      />
      <span className="w-14 text-center text-[11px] text-muted-foreground tabular-nums" aria-live="polite">
        {query ? (state.matches.length ? `${state.index + 1} / ${state.matches.length}` : 'No match') : ''}
      </span>
      <Button variant="ghost" size="icon-sm" aria-label="Previous match" disabled={!state.matches.length} onClick={() => stepFind(editor, -1)}>
        <ChevronUp />
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="Next match" disabled={!state.matches.length} onClick={() => stepFind(editor, 1)}>
        <ChevronDown />
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="Close find" onClick={onClose}>
        <X />
      </Button>
    </div>
  )
}
