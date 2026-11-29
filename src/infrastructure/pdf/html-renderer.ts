import katex from 'katex'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PdfSettings } from '@shared/types'
import { CALLOUT_LABELS } from '@shared/constants'
import { inlineText, walkBlocks, type BlockNode, type DocumentIR, type InlineNode } from '@core/document/ir'
import { svgSize, withIntrinsicSize } from '@core/document/svg'
import { themeCss, type ThemeMetrics } from './themes'

/**
 * Renders the document IR to a self-contained HTML page that Chromium prints to PDF.
 * Typography, page breaks, callouts and equations are all handled by CSS and KaTeX, which is why the
 * output no longer contains missing-glyph boxes: Chromium falls back across system fonts per character.
 */

export interface KatexAssets {
  /** katex.min.css with its font files inlined as data URIs. */
  css: string
}

const cache = new Map<string, KatexAssets>()

/** Loads KaTeX's stylesheet from its dist folder and inlines the woff2 fonts so the HTML needs no external files. */
export function loadKatexAssets(distDir: string): KatexAssets {
  const cached = cache.get(distDir)
  if (cached) return cached
  const raw = readFileSync(join(distDir, 'katex.min.css'), 'utf8')
  const css = raw.replace(/src:([^;}]+)/g, (_match, sources: string) => {
    const woff2 = /url\(([^)]*?\.woff2)\)/.exec(sources)
    if (!woff2) return `src:${sources}`
    const file = woff2[1].replace(/^['"]|['"]$/g, '')
    const data = readFileSync(join(distDir, file)).toString('base64')
    return `src:url(data:font/woff2;base64,${data}) format("woff2")`
  })
  const assets = { css }
  cache.set(distDir, assets)
  return assets
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function math(latex: string, display: boolean): string {
  try {
    return katex.renderToString(latex, { displayMode: display, throwOnError: true, strict: 'ignore', output: 'htmlAndMathml' })
  } catch {
    // Unparseable LaTeX is shown as source in a visible "needs review" style rather than dropped.
    return `<span class="math-error" title="This formula could not be rendered">${escapeHtml(latex)}</span>`
  }
}

function inline(nodes: InlineNode[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return escapeHtml(node.text)
        case 'strong':
          return `<strong>${inline(node.children)}</strong>`
        case 'em':
          return `<em>${inline(node.children)}</em>`
        case 'code':
          return `<code>${escapeHtml(node.text)}</code>`
        case 'math':
          return math(node.latex, false)
        case 'marker':
          return node.kind === 'unclear'
            ? `<span class="marker unclear">${escapeHtml(node.text)}<sup>?</sup></span>`
            : `<span class="marker review">[To review: ${escapeHtml(node.text)}]</span>`
        case 'br':
          return '<br>'
      }
    })
    .join('')
}

const CALLOUT_TITLES: Record<string, string> = CALLOUT_LABELS

/** Callouts whose title replaces the generic label instead of being appended to it (the AI writes it in the page language). */
const TITLE_REPLACES_LABEL = new Set(['margin'])

class HtmlRenderer {
  private equation = 0
  private heading = 0
  constructor(private readonly settings: PdfSettings) {}

  blocks(nodes: BlockNode[]): string {
    return nodes.map((block) => this.block(block)).join('\n')
  }

  private block(block: BlockNode): string {
    switch (block.type) {
      case 'heading': {
        // Anchors for the table of contents (internal links survive Chromium's PDF printing).
        const id = block.level <= 3 ? ` id="sec-${++this.heading}"` : ''
        return `<h${block.level}${id}>${inline(block.children)}</h${block.level}>`
      }
      case 'paragraph':
        return `<p>${inline(block.children)}</p>`
      case 'list': {
        const tag = block.ordered ? 'ol' : 'ul'
        const start = block.ordered && block.start !== 1 ? ` start="${block.start}"` : ''
        const items = block.items
          .map((item) => {
            const box = item.checked === null ? '' : `<span class="task">${item.checked ? '☑' : '☐'}</span> `
            return `<li>${box}${this.itemContent(item.children)}</li>`
          })
          .join('')
        return `<${tag}${start}>${items}</${tag}>`
      }
      case 'math': {
        const number = this.settings.numberEquations ? `<span class="eq-number">(${++this.equation})</span>` : ''
        return `<div class="equation">${math(block.latex, true)}${number}</div>`
      }
      case 'code':
        return `<pre><code>${escapeHtml(block.text)}</code></pre>`
      case 'quote':
        return `<blockquote>${this.blocks(block.children)}</blockquote>`
      case 'table': {
        const align = (index: number) => (block.align[index] ? ` style="text-align:${block.align[index]}"` : '')
        const head = `<tr>${block.header.map((cell, index) => `<th${align(index)}>${inline(cell)}</th>`).join('')}</tr>`
        const body = block.rows.map((row) => `<tr>${row.map((cell, index) => `<td${align(index)}>${inline(cell)}</td>`).join('')}</tr>`).join('')
        return `<table><thead>${head}</thead><tbody>${body}</tbody></table>`
      }
      case 'callout': {
        const label = CALLOUT_TITLES[block.kind] ?? block.kind
        const title = !block.title ? label : TITLE_REPLACES_LABEL.has(block.kind) ? escapeHtml(block.title) : `${label} — ${escapeHtml(block.title)}`
        return `<section class="callout callout-${block.kind}"><div class="callout-title">${title}</div>${this.blocks(block.children)}</section>`
      }
      case 'diagram': {
        if (!block.svg) return '<p><span class="marker review">[To review: a diagram from the source could not be redrawn]</span></p>'
        // Drawn through <img>: an SVG image cannot run scripts or load anything, whatever the model wrote.
        const { width } = svgSize(block.svg)
        const data = Buffer.from(withIntrinsicSize(block.svg), 'utf8').toString('base64')
        return `<figure class="diagram"><img alt="Diagram redrawn from the source" src="data:image/svg+xml;base64,${data}" style="width:${Math.round(Math.min(width, 640))}px"></figure>`
      }
      case 'rule':
        return '<hr>'
    }
  }

  /** A list item with a single paragraph renders inline to avoid extra spacing. */
  private itemContent(children: BlockNode[]): string {
    if (children.length === 1 && children[0].type === 'paragraph') return inline(children[0].children)
    return this.blocks(children)
  }
}

export interface RenderMeta {
  title: string
  author: string
  date: string
}

export const PAGE_METRICS: Record<PdfSettings['pageSize'], { widthMm: number; heightMm: number }> = {
  A4: { widthMm: 210, heightMm: 297 },
  Letter: { widthMm: 215.9, heightMm: 279.4 }
}

/**
 * Table of contents from the two top heading levels used in the document, linked to the heading anchors (numbered
 * in the same order as HtmlRenderer assigns them). Page numbers are not shown: Chromium cannot compute them.
 */
function tableOfContents(ir: DocumentIR): string {
  const headings: { level: number; text: string; anchor: number }[] = []
  let anchor = 0
  // Same depth-first order as the renderer, so nested headings keep the anchors in step.
  walkBlocks(ir.blocks, (block) => {
    if (block.type !== 'heading' || block.level > 3) return
    headings.push({ level: block.level, text: inlineText(block.children).trim(), anchor: ++anchor })
  })
  const levels = [...new Set(headings.map((item) => item.level))].sort().slice(0, 2)
  const entries = headings.filter((item) => levels.includes(item.level) && item.text)
  if (entries.length < 2) return ''
  const items = entries.map((item) => `<li class="toc-${levels.indexOf(item.level) + 1}"><a href="#sec-${item.anchor}">${escapeHtml(item.text)}</a></li>`).join('')
  return `<nav class="toc"><h2>Contents</h2><ol>${items}</ol></nav>`
}

export function renderDocumentHtml(ir: DocumentIR, settings: PdfSettings, meta: RenderMeta, assets: KatexAssets): string {
  const renderer = new HtmlRenderer(settings)
  const body = renderer.blocks(ir.blocks)
  const toc = settings.tableOfContents ? tableOfContents(ir) : ''
  const metrics: ThemeMetrics = { fontSize: settings.fontSize, font: settings.font }
  const cover = settings.coverPage
    ? `<section class="cover"><div class="cover-inner"><h1 class="cover-title">${escapeHtml(meta.title)}</h1><div class="cover-rule"></div>${
        meta.author ? `<div class="cover-author">${escapeHtml(meta.author)}</div>` : ''
      }<div class="cover-date">${escapeHtml(meta.date)}</div></div></section>`
    : ''
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(meta.title)}</title>
<style>${assets.css}</style>
<style>${themeCss(settings.theme, metrics)}</style>
</head>
<body class="theme-${settings.theme}">
${cover}
${toc}
<main class="document">
${body || '<p class="empty">This document has no content yet.</p>'}
</main>
</body>
</html>`
}

/** Header and footer templates for Chromium's printToPDF (they use their own tiny stylesheet). */
export function headerFooterTemplates(settings: PdfSettings, meta: RenderMeta): { header: string; footer: string } {
  const style = `font-family:${settings.font.includes(' ') ? `'${settings.font}'` : settings.font},serif;font-size:8.5pt;color:#6b6f80;width:100%;padding:0 ${settings.marginMm}mm;box-sizing:border-box;display:flex;justify-content:space-between;align-items:center;`
  const headerText = escapeHtml(settings.headerText.trim() || meta.title)
  const header = settings.showHeader
    ? `<div style="${style}"><span>${headerText}</span><span>${escapeHtml(meta.author)}</span></div>`
    : '<div></div>'
  const footer = settings.pageNumbers
    ? `<div style="${style}justify-content:center;"><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`
    : '<div></div>'
  return { header, footer }
}
