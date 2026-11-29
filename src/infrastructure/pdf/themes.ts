import type { DocumentTheme, PdfFont } from '@shared/types'

export interface ThemeMetrics {
  fontSize: number
  font: PdfFont
}

const SERIF_STACK = "'Cambria', 'Georgia', 'Times New Roman', 'Liberation Serif', serif"
const SANS_STACK = "'Segoe UI', 'Calibri', 'Arial', 'Helvetica Neue', sans-serif"

const fontStack = (font: PdfFont): string => {
  const quoted = font.includes(' ') ? `'${font}'` : font
  return ['Segoe UI', 'Calibri', 'Arial'].includes(font) ? `${quoted}, ${SANS_STACK}` : `${quoted}, ${SERIF_STACK}`
}

/** Rules shared by every theme: pagination, equations, callouts, markers, tables. */
function base(metrics: ThemeMetrics, palette: { accent: string; muted: string; rule: string; soft: string }): string {
  const { fontSize } = metrics
  return `
    * { box-sizing: border-box; }
    html { font-size: ${fontSize}pt; }
    body { margin: 0; font-family: ${fontStack(metrics.font)}; color: #15161f; line-height: 1.45; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .document > :first-child { margin-top: 0; }
    p { margin: 0 0 0.65em; orphans: 3; widows: 3; text-align: left; hyphens: auto; }
    h1, h2, h3, h4, h5, h6 { line-height: 1.22; break-after: avoid; page-break-after: avoid; margin: 1.3em 0 0.45em; font-weight: 700; }
    h1 { font-size: 1.85em; } h2 { font-size: 1.42em; } h3 { font-size: 1.17em; } h4 { font-size: 1.04em; } h5, h6 { font-size: 1em; }
    h1 + h2, h2 + h3 { margin-top: 0.5em; }
    ul, ol { margin: 0 0 0.7em; padding-left: 1.6em; }
    li { margin: 0.12em 0; }
    li > ul, li > ol { margin-bottom: 0.2em; }
    .task { font-size: 0.95em; }
    strong { font-weight: 700; }
    code { font-family: 'Cascadia Code', Consolas, 'Courier New', monospace; font-size: 0.9em; background: ${palette.soft}; padding: 0.05em 0.3em; border-radius: 3px; }
    pre { background: ${palette.soft}; border: 1px solid ${palette.rule}; border-radius: 4px; padding: 0.6em 0.8em; margin: 0 0 0.8em; white-space: pre-wrap; break-inside: avoid; }
    pre code { background: none; padding: 0; font-size: 0.88em; }
    blockquote { margin: 0 0 0.8em; padding: 0.1em 0 0.1em 1em; border-left: 3px solid ${palette.rule}; color: #4a4d5c; }
    hr { border: 0; border-top: 1px solid ${palette.rule}; margin: 1.2em 0; }
    table { border-collapse: collapse; width: 100%; margin: 0.4em 0 0.9em; font-size: 0.94em; break-inside: auto; }
    th, td { border: 1px solid ${palette.rule}; padding: 0.3em 0.55em; vertical-align: top; }
    th { background: ${palette.soft}; font-weight: 700; text-align: left; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    .equation { display: flex; align-items: center; justify-content: center; gap: 1em; margin: 0.5em 0 0.8em; break-inside: avoid; page-break-inside: avoid; }
    .equation .katex-display { margin: 0; flex: 1; }
    .eq-number { color: ${palette.muted}; font-variant-numeric: tabular-nums; }
    .katex { font-size: 1.06em; }
    .math-error { font-family: Consolas, monospace; background: #fff1f1; color: #b4232f; border: 1px dashed #e08a92; padding: 0 0.25em; border-radius: 3px; }
    .marker { border-radius: 3px; padding: 0 0.2em; }
    .marker.unclear { background: #fff6dc; box-shadow: inset 0 -1px 0 #d9a400; }
    .marker.unclear sup { color: #9a6b00; font-size: 0.7em; }
    .marker.review { background: #fff1f1; color: #9c2430; font-style: italic; }
    .callout { margin: 0.7em 0 1em; padding: 0.65em 0.9em 0.45em; border: 1px solid ${palette.rule}; border-left: 4px solid ${palette.accent}; border-radius: 4px; background: ${palette.soft}; break-inside: avoid; page-break-inside: avoid; }
    .callout > :last-child { margin-bottom: 0; }
    .callout-title { font-weight: 700; margin-bottom: 0.3em; font-size: 0.96em; letter-spacing: 0.01em; color: ${palette.accent}; }
    .callout-proof { background: transparent; border-left-color: ${palette.muted}; }
    .callout-proof .callout-title { color: ${palette.muted}; font-style: italic; font-weight: 600; }
    .callout-example { border-left-color: #2f7a4f; } .callout-example .callout-title { color: #2f7a4f; }
    .callout-warning { border-left-color: #c2410c; background: #fff4ec; } .callout-warning .callout-title { color: #c2410c; }
    .callout-note { border-left-color: ${palette.muted}; } .callout-note .callout-title { color: ${palette.muted}; }
    .diagram { margin: 0.8em 0 0.3em; text-align: center; break-inside: avoid; page-break-inside: avoid; }
    .diagram img { max-width: 100%; height: auto; }
    .diagram + p > em:only-child { display: block; text-align: center; color: ${palette.muted}; font-size: 0.92em; }
    .callout-exercise { border-left-color: #1d5fa8; background: #eef4fc; } .callout-exercise .callout-title { color: #1d5fa8; }
    .callout-solution { background: transparent; border-style: dashed; border-left: 4px solid #8a8fa3; } .callout-solution .callout-title { color: #6b6f80; font-weight: 600; }
    .callout-correction { border-left-color: #2f7a4f; background: #eef8f1; } .callout-correction .callout-title { color: #2f7a4f; }
    .toc { break-after: page; page-break-after: always; }
    .toc h2 { border: 0; margin-top: 0; }
    .toc ol { list-style: none; padding-left: 0; margin: 0; }
    .toc li { margin: 0.3em 0; }
    .toc li.toc-2 { padding-left: 1.4em; font-size: 0.95em; }
    .toc a { color: inherit; text-decoration: none; }
    .callout-margin { border-left-color: #b7791f; background: #fffaeb; font-size: 0.93em; } .callout-margin .callout-title { color: #8a5a00; }
    .callout-ai-suggestion { border: 2px dashed #c81e2f; border-left-width: 2px; background: #fff5f5; }
    .callout-ai-suggestion .callout-title { color: #c81e2f; text-transform: uppercase; font-size: 0.82em; letter-spacing: 0.06em; }
    .cover { height: 100vh; display: flex; align-items: center; justify-content: center; break-after: page; page-break-after: always; text-align: center; }
    .cover-title { font-size: 2.6em; margin: 0 0 0.4em; border: 0; background: none; color: inherit; padding: 0; }
    .cover-rule { width: 70px; height: 3px; background: ${palette.accent}; margin: 0 auto 1.2em; }
    .cover-author { font-size: 1.25em; margin-bottom: 0.4em; }
    .cover-date { color: ${palette.muted}; }
    .empty { color: ${palette.muted}; font-style: italic; }
  `
}

const THEMES: Record<DocumentTheme, (metrics: ThemeMetrics) => string> = {
  academic: (metrics) =>
    base(metrics, { accent: '#2b3a67', muted: '#5b6078', rule: '#cfd3e0', soft: '#f4f5f9' }) +
    `
    body { line-height: 1.5; }
    p { text-align: justify; }
    h1 { border-bottom: 2px solid #2b3a67; padding-bottom: 0.25em; color: #1c2541; }
    h2 { color: #2b3a67; }
    h3 { font-style: italic; font-weight: 600; }
    .callout-definition, .callout-theorem { background: #f7f8fc; }
    .callout-theorem { border-left-color: #8a2d3b; } .callout-theorem .callout-title { color: #8a2d3b; }
    `,
  minimal: (metrics) =>
    base(metrics, { accent: '#111318', muted: '#6d7180', rule: '#e1e3ea', soft: '#f7f7f9' }) +
    `
    body { font-family: ${['Segoe UI', 'Calibri', 'Arial'].includes(metrics.font) ? fontStack(metrics.font) : SANS_STACK}; line-height: 1.55; }
    h1, h2, h3 { font-weight: 600; letter-spacing: -0.01em; }
    h1 { font-size: 1.7em; }
    .callout { border-left-width: 3px; background: transparent; }
    `,
  professional: (metrics) =>
    base(metrics, { accent: '#0f4c81', muted: '#5a6270', rule: '#d3d9e2', soft: '#f3f6fa' }) +
    `
    body { font-family: ${['Segoe UI', 'Calibri', 'Arial'].includes(metrics.font) ? fontStack(metrics.font) : SANS_STACK}; line-height: 1.42; }
    h1 { background: #0f4c81; color: #fff; padding: 0.35em 0.6em; border-radius: 3px; font-size: 1.55em; }
    h2 { color: #0f4c81; border-bottom: 1px solid #d3d9e2; padding-bottom: 0.15em; font-size: 1.3em; }
    h3 { color: #1b3a5c; }
    p { margin-bottom: 0.55em; }
    th { background: #0f4c81; color: #fff; }
    `,
  study: (metrics) =>
    base(metrics, { accent: '#6541f2', muted: '#5f5a82', rule: '#ddd8f5', soft: '#f6f3ff' }) +
    `
    body { line-height: 1.55; }
    h1 { color: #3b22a8; }
    h2 { color: #4b2bc4; border-left: 5px solid #6541f2; padding-left: 0.5em; }
    .callout-definition { background: #efeaff; }
    .callout-example { background: #e9f7ee; }
    .callout-theorem { background: #fff7e6; border-left-color: #b26a00; } .callout-theorem .callout-title { color: #b26a00; }
    li { margin: 0.2em 0; }
    `
}

export function themeCss(theme: DocumentTheme, metrics: ThemeMetrics): string {
  return THEMES[theme](metrics)
}
