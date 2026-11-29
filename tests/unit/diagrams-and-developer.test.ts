import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { sanitizeSvg, svgSize, withIntrinsicSize } from '@core/document/svg'
import { parseDocument } from '@core/document/ir'
import { checkPageContent } from '@core/document/checks'
import { normalizeNotesOutput } from '@core/notes/content'
import { buildNotesPrompt } from '@core/processing/notes-prompt'
import { systemPromptCatalog, toPromptView } from '@core/processing/prompt-view'
import { DeveloperAccess, hashPassphrase } from '@core/application/developer-access'
import { renderDocumentHtml } from '@infra/pdf/html-renderer'
import { buildDocx } from '@infra/export/docx'
import { DEFAULT_NOTES_OPTIONS, DEFAULT_PDF_SETTINGS } from '@shared/constants'

const DIAGRAM = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 120">',
  '<defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto"><path d="M0,0 L9,3 L0,6 z"/></marker></defs>',
  '<rect x="10" y="40" width="80" height="40" fill="#fff" stroke="#222"/><text x="50" y="65" text-anchor="middle" font-size="14">Ready</text>',
  '<line x1="90" y1="60" x2="200" y2="60" stroke="#222" marker-end="url(#arrow)"/>',
  '</svg>'
].join('')

describe('SVG sanitiser', () => {
  it('keeps a plain drawing intact and well-formed', () => {
    const svg = sanitizeSvg(DIAGRAM)!
    expect(svg).toContain('<marker id="arrow"')
    expect(svg).toContain('marker-end="url(#arrow)"')
    expect(svg).toContain('>Ready</text>')
    expect(svgSize(svg)).toEqual({ width: 300, height: 120 })
    expect(withIntrinsicSize(svg)).toMatch(/<svg[^>]* width="300" height="120">/)
  })

  it('removes scripts, event handlers, external references and entity tricks', () => {
    const hostile = [
      '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///C:/Windows/win.ini">]>',
      '<svg viewBox="0 0 100 100" onload="alert(1)"><script>alert(2)</script>',
      '<style>@import url(http://evil.test/x.css)</style>',
      '<image href="file:///C:/secret.png" width="10" height="10"/>',
      '<foreignObject><div>html</div></foreignObject>',
      '<use href="http://evil.test/a.svg#x"/><use xlink:href="#ok"/>',
      '<a href="javascript:alert(3)"><text x="1" y="9">link</text></a>',
      '<rect width="10" height="10" fill="url(http://evil.test/p)" style="fill: url(http://evil.test)" stroke="#000"/>',
      '<circle cx="5" cy="5" r="4" onclick="x()"/>&xxe;'
    ].join('')
    const svg = sanitizeSvg(hostile)!
    for (const forbidden of ['script', 'onload', 'onclick', 'alert', '@import', '<image', 'foreignObject', 'evil.test', 'file:', 'javascript', '<!DOCTYPE', 'ENTITY', '<a ', 'style=']) {
      expect(svg).not.toContain(forbidden)
    }
    expect(svg).toContain('<use xlink:href="#ok"/>')
    expect(svg).toContain('<circle cx="5" cy="5" r="4"/>')
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(svg).not.toContain('fill="url(')
  })

  it('closes unbalanced tags and rejects input without a drawing', () => {
    expect(sanitizeSvg('<svg viewBox="0 0 10 10"><g><rect width="5" height="5">')).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g><rect width="5" height="5"></rect></g></svg>')
    expect(sanitizeSvg('no drawing here')).toBeNull()
    expect(sanitizeSvg('<svg viewBox="0 0 10 10"></svg>')).toBeNull()
    expect(sanitizeSvg(`<svg>${'x'.repeat(400_000)}</svg>`)).toBeNull()
  })
})

describe('redrawn diagrams in documents', () => {
  const page = `## Process states\n\n\`\`\`svg\n${DIAGRAM}\n\`\`\`\n\n*Figure: process states*`

  it('parses ```svg blocks as diagrams and keeps a page that is only a diagram', () => {
    const [, diagram] = parseDocument(page).blocks
    expect(diagram).toMatchObject({ type: 'diagram' })
    expect(diagram.type === 'diagram' && diagram.svg).toContain('<rect')
    expect(normalizeNotesOutput(`\`\`\`svg\n${DIAGRAM}\n\`\`\``)).toContain('```svg')
    expect(normalizeNotesOutput('```markdown\n# Title\n```')).toBe('# Title')
  })

  it('draws the diagram in the PDF through an <img>, never as inline markup', () => {
    const html = renderDocumentHtml(parseDocument(page), DEFAULT_PDF_SETTINGS, { title: 'T', author: '', date: '' }, { css: '' })
    const match = /<figure class="diagram"><img [^>]*src="data:image\/svg\+xml;base64,([^"]+)"/.exec(html)
    expect(match).not.toBeNull()
    expect(Buffer.from(match![1], 'base64').toString()).toContain('width="300" height="120"')
    expect(html).not.toContain('<svg')
  })

  it('embeds the diagram as a picture in Word, and flags an unusable one', async () => {
    const docx = await buildDocx(parseDocument(page), DEFAULT_PDF_SETTINGS, { title: 'T', author: '', date: '' })
    expect(docx.includes(Buffer.from('word/media/'))).toBe(true)
    const broken = '```svg\n<svg><script>x</script></svg>\n```'
    expect(checkPageContent('p1', broken).map((check) => check.kind)).toContain('invalid_diagram')
    const html = renderDocumentHtml(parseDocument(broken), DEFAULT_PDF_SETTINGS, { title: 'T', author: '', date: '' }, { css: '' })
    expect(html).toContain('a diagram from the source could not be redrawn')
  })

  it('puts the drawing rules in the system prompt only when the option is on', () => {
    const base = { documentTitle: 'Doc', language: 'fr', pageNumber: 1, totalPages: 1 }
    const on = buildNotesPrompt({ ...base, options: { ...DEFAULT_NOTES_OPTIONS, redrawDiagrams: true } })
    const off = buildNotesPrompt({ ...base, options: { ...DEFAULT_NOTES_OPTIONS, redrawDiagrams: false } })
    expect(on.system).toContain('```svg')
    expect(on.full).not.toContain('```svg')
    expect(off.system).not.toContain('```svg')
    expect(off.system).toContain('[[review: short description]]')
  })
})

describe('hidden system prompts and developer access', () => {
  it('strips the system instructions from previews unless developer access is unlocked', () => {
    const prompt = buildNotesPrompt({ documentTitle: 'Doc', language: 'auto', pageNumber: 1, totalPages: 1, options: DEFAULT_NOTES_OPTIONS })
    expect(toPromptView(prompt, false).system).toBeNull()
    expect(toPromptView(prompt, false).full).toBe(prompt.full)
    expect(toPromptView(prompt, true).system).toBe(prompt.system)
    expect(systemPromptCatalog().map((entry) => entry.id)).toEqual(['academic', 'verification', 'notes', 'notes-no-diagrams', 'page-analysis', 'document-analysis', 'gap-suggestion', 'form-extraction'])
  })

  it('is unavailable without a configured hash, and unlocks only with the right passphrase', async () => {
    expect(new DeveloperAccess(undefined).status()).toEqual({ available: false, unlocked: false })
    await expect(new DeveloperAccess('garbage').unlock('x')).rejects.toMatchObject({ code: 'VALIDATION' })

    const access = new DeveloperAccess(hashPassphrase('correct horse battery'))
    expect(access.status()).toEqual({ available: true, unlocked: false })
    expect(() => access.require()).toThrow()
    await expect(access.unlock('wrong passphrase')).rejects.toMatchObject({ message: 'Incorrect passphrase.' })
    expect(access.isUnlocked).toBe(false)
    expect(await access.unlock('correct horse battery')).toEqual({ available: true, unlocked: true })
    expect(() => access.require()).not.toThrow()
    expect(access.lock()).toEqual({ available: true, unlocked: false })
  })

  it('accepts the hash written by the setup script, which keeps other .env lines', async () => {
    const tmp = resolve(import.meta.dirname, '../.tmp')
    mkdirSync(tmp, { recursive: true })
    const dir = mkdtempSync(join(tmp, 'env-'))
    const env = join(dir, '.env')
    writeFileSync(env, 'OTHER=1\nMAIN_VITE_DEV_ACCESS=old\n')
    const script = resolve(import.meta.dirname, '../../scripts/dev-access.mjs')
    execFileSync(process.execPath, [script, '--env', env], { input: 'a long dev passphrase\na long dev passphrase\n' })
    const text = readFileSync(env, 'utf8')
    expect(text.startsWith('OTHER=1\n')).toBe(true)
    const secret = /^MAIN_VITE_DEV_ACCESS=(.+)$/m.exec(text)![1]
    expect(text.match(/MAIN_VITE_DEV_ACCESS=/g)).toHaveLength(1)
    expect(await new DeveloperAccess(secret).unlock('a long dev passphrase')).toMatchObject({ unlocked: true })

    execFileSync(process.execPath, [script, '--env', env, '--remove'])
    expect(readFileSync(env, 'utf8')).toBe('OTHER=1\n')
  })
})
