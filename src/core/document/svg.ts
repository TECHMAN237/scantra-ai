/**
 * Sanitiser for the SVG diagrams the AI redraws. The SVG comes from a model, so it is treated as untrusted:
 * it is rebuilt from an allowlist of drawing elements and attributes, links may only point inside the drawing
 * (`#id`), and the output is always well-formed. Nothing can run a script, load a file or reach the network,
 * whether it is shown in an <img> (editor, PDF) or rasterised by sharp (Word).
 * Pure and dependency-free: used by the main process and the renderer.
 */

/** Allowed elements, by lower-case name, with their canonical (case-sensitive) SVG spelling. */
const ELEMENTS = new Map(
  [
    'svg', 'g', 'defs', 'marker', 'symbol', 'use', 'title', 'desc',
    'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
    'text', 'tspan', 'linearGradient', 'radialGradient', 'stop', 'clipPath'
  ].map((name) => [name.toLowerCase(), name])
)

/** Elements whose whole content is dropped, not just the tags. */
const DROP_WITH_CONTENT = new Set(['script', 'style', 'foreignobject', 'iframe', 'object', 'embed', 'audio', 'video', 'canvas', 'image', 'a', 'animate', 'animatemotion', 'animatetransform', 'set', 'metadata', 'filter', 'pattern', 'mask', 'switch'])

const ATTRIBUTES = new Map(
  [
    'xmlns', 'xmlns:xlink', 'version', 'id', 'viewBox', 'preserveAspectRatio', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
    'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points', 'transform', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width',
    'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'opacity',
    'font-size', 'font-family', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'alignment-baseline',
    'baseline-shift', 'letter-spacing', 'text-decoration', 'dx', 'dy', 'rotate', 'marker-start', 'marker-mid', 'marker-end',
    'markerWidth', 'markerHeight', 'markerUnits', 'refX', 'refY', 'orient', 'offset', 'stop-color', 'stop-opacity',
    'gradientUnits', 'gradientTransform', 'fx', 'fy', 'clip-path', 'clipPathUnits', 'clip-rule', 'href', 'xlink:href', 'style',
    'visibility', 'display', 'color', 'vector-effect', 'pathLength', 'textLength', 'lengthAdjust'
  ].map((name) => [name.toLowerCase(), name])
)

const MAX_SOURCE = 300_000
const SAFE_STYLE = /^[a-z0-9\s:;#.,%()'"_-]*$/i

const escapeAttribute = (value: string) => value.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const escapeText = (value: string) => value.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/>/g, '&gt;')

/** Only references inside the drawing: `#id` and `url(#id)`. */
function safeValue(name: string, value: string): string | null {
  const compact = value.replace(/[\s\u0000-\u001f]/g, '').toLowerCase()
  if (compact.includes('javascript:') || compact.includes('data:') || compact.includes('expression(') || compact.includes('@import')) return null
  if (name === 'href' || name === 'xlink:href') return /^#[\w.:-]+$/.test(value.trim()) ? value.trim() : null
  for (const match of compact.matchAll(/url\(([^)]*)\)/g)) {
    if (!/^['"]?#[\w.:-]+['"]?$/.test(match[1])) return null
  }
  if (name === 'style' && !SAFE_STYLE.test(value)) return null
  return value
}

function attributesOf(source: string): string {
  const kept: string[] = []
  const seen = new Set<string>()
  for (const match of source.matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    const canonical = ATTRIBUTES.get(match[1].toLowerCase())
    if (!canonical || seen.has(canonical)) continue
    const value = safeValue(canonical, match[2] ?? match[3] ?? match[4] ?? '')
    if (value === null) continue
    seen.add(canonical)
    kept.push(`${canonical}="${escapeAttribute(value)}"`)
  }
  return kept.length ? ` ${kept.join(' ')}` : ''
}

/**
 * Returns a safe, well-formed SVG document, or null when the source does not contain a usable `<svg>` drawing.
 * Unknown elements are dropped (their text kept, except for elements that are dropped with their content).
 */
export function sanitizeSvg(source: string): string | null {
  if (typeof source !== 'string' || source.length > MAX_SOURCE) return null
  const cleaned = source
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_match, text: string) => text.replace(/</g, '&lt;'))
    .replace(/<!DOCTYPE[\s\S]*?(\[[\s\S]*?\])?\s*>/gi, '')
    .replace(/<!ENTITY[\s\S]*?>/gi, '')
  const start = cleaned.search(/<svg[\s>]/i)
  if (start === -1) return null

  const out: string[] = []
  const stack: string[] = []
  let dropping: { name: string; depth: number } | null = null
  let rootClosed = false
  const pattern = /<(\/?)([a-zA-Z][\w:.-]*)([^>]*?)(\/?)>|([^<]+)|(<)/g
  for (const match of cleaned.slice(start).matchAll(pattern)) {
    if (rootClosed) break
    const [, closing, rawName, rawAttributes, selfClosing, text] = match
    if (text !== undefined || match[6] !== undefined) {
      if (!dropping && stack.length) out.push(escapeText(text ?? '&lt;'))
      continue
    }
    const lower = rawName.toLowerCase()
    if (dropping) {
      if (lower === dropping.name) dropping.depth += closing ? -1 : selfClosing ? 0 : 1
      if (dropping.depth <= 0) dropping = null
      continue
    }
    if (DROP_WITH_CONTENT.has(lower)) {
      if (!closing && !selfClosing) dropping = { name: lower, depth: 1 }
      continue
    }
    const name = ELEMENTS.get(lower)
    if (!name) continue
    if (stack.length === 0 && (closing || name !== 'svg')) continue
    if (closing) {
      const index = stack.lastIndexOf(name)
      if (index === -1) continue
      // Close anything left open inside it, so the output stays well-formed.
      while (stack.length > index) out.push(`</${stack.pop()}>`)
      if (stack.length === 0) rootClosed = true
      continue
    }
    let attributes = attributesOf(rawAttributes)
    if (stack.length === 0 && !/\sxmlns="/.test(attributes)) attributes = ` xmlns="http://www.w3.org/2000/svg"${attributes}`
    if (selfClosing) {
      out.push(`<${name}${attributes}/>`)
      if (stack.length === 0) rootClosed = true
    } else {
      out.push(`<${name}${attributes}>`)
      stack.push(name)
    }
  }
  while (stack.length) out.push(`</${stack.pop()}>`)
  const svg = out.join('')
  // A drawing needs at least one shape or text.
  return /<(path|rect|circle|ellipse|line|polyline|polygon|text|use)[\s/>]/.test(svg) ? svg : null
}

/** Intrinsic size of a sanitised SVG, from its viewBox or width/height; falls back to 600 × 400. */
export function svgSize(svg: string): { width: number; height: number } {
  const root = /<svg\b[^>]*>/.exec(svg)?.[0] ?? ''
  const box = /viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/.exec(root)
  if (box && Number(box[1]) > 0 && Number(box[2]) > 0) return { width: Number(box[1]), height: Number(box[2]) }
  const width = Number(/\swidth="([\d.]+)(?:px)?"/.exec(root)?.[1])
  const height = Number(/\sheight="([\d.]+)(?:px)?"/.exec(root)?.[1])
  return width > 0 && height > 0 ? { width, height } : { width: 600, height: 400 }
}

/** Same SVG with an explicit width and height, so it has a definite size wherever it is drawn. */
export function withIntrinsicSize(svg: string): string {
  const { width, height } = svgSize(svg)
  return svg.replace(/<svg\b([^>]*)>/, (_match, attributes: string) => {
    const rest = attributes.replace(/\s(width|height)="[^"]*"/g, '')
    const box = /\sviewBox="/.test(rest) ? '' : ` viewBox="0 0 ${width} ${height}"`
    return `<svg${rest}${box} width="${width}" height="${height}">`
  })
}
