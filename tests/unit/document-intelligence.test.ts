import { describe, expect, it } from 'vitest'
import { MathFraction, MathRun, MathSubSuperScript } from 'docx'
import { parseDocument, inlineText, collectInline, firstHeading } from '@core/document/ir'
import { checkPageContent, isValidLatex } from '@core/document/checks'
import {
  analysisInputHash,
  applyDetectedNumbers,
  flagUncertainPages,
  pageSourceHash,
  parseDocumentAnalysisOutput,
  parsePageAnalysisOutput,
  proposalDiffers,
  reconcileOrder,
  type AnalyzedPage
} from '@core/notes/ordering'
import { buildDocumentAnalysisPrompt, buildGapSuggestionPrompt, buildPageAnalysisPrompt, buildNotesPrompt } from '@core/processing/notes-prompt'
import { bestFreeModel, findFreeModel, FREE_MODEL_REGISTRY, freeModelsFor, NO_FREE_MODEL_NOTES, sortByCapability } from '@infra/ai/free-models'
import { FreeModelPolicy } from '@infra/ai/policy'
import { latexToOmml, latexToUnicode } from '@infra/export/latex-omml'
import { buildDocx } from '@infra/export/docx'
import { DEFAULT_PDF_SETTINGS } from '@shared/constants'
import type { PageAnalysis } from '@shared/types'
import { readZipEntry } from '../helpers'

// ---------- Free-model registry and policy ----------

describe('free-model registry', () => {
  it('only contains entries verified against official sources, with dates', () => {
    expect(FREE_MODEL_REGISTRY.length).toBeGreaterThan(0)
    for (const entry of FREE_MODEL_REGISTRY) {
      expect(entry.free).toBe(true)
      expect(entry.sources.length).toBeGreaterThan(0)
      expect(entry.sources.every((url) => url.startsWith('https://aistudio.google.com/') || url.startsWith('https://ai.google.dev/'))).toBe(true)
      expect(entry.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(entry.vision && entry.imageInput && entry.structuredOutput).toBe(true)
    }
  })

  it('never lists paid models and reports providers without a free model honestly', () => {
    expect(findFreeModel('gemini', 'gemini-4-carbon')).toBeUndefined()
    expect(findFreeModel('gemini', 'gemini-3.1-pro-preview')).toBeUndefined()
    expect(freeModelsFor('openai')).toEqual([])
    expect(bestFreeModel('openai', 'notes')).toBeNull()
    expect(NO_FREE_MODEL_NOTES.openai).toContain('No verified free API model is currently available')
  })

  it('ranks from weakest to strongest and auto-selects a stable model', () => {
    const tiers = sortByCapability(freeModelsFor('gemini')).map((entry) => entry.tier)
    const rank = { basic: 0, standard: 1, advanced: 2, best_free: 3 }
    for (let index = 1; index < tiers.length; index++) expect(rank[tiers[index]]).toBeGreaterThanOrEqual(rank[tiers[index - 1]])
    expect(bestFreeModel('gemini', 'notes')?.id).toBe('gemini-4-hydrogen')
    expect(bestFreeModel('gemini', 'notes', new Set(['gemini-3.5-flash-lite', 'gemini-2.5-pro']))?.id).toBe('gemini-3.5-flash-lite')
  })

  it('blocks unknown models in Free Mode and explains the alternatives', () => {
    const policy = new FreeModelPolicy(true)
    expect(policy.isAllowed('gemini', 'gemini-3.8-flash')).toBe(true)
    expect(policy.isAllowed('gemini', 'gemini-4-carbon')).toBe(false)
    expect(policy.isAllowed('openai', 'gpt-6-luna')).toBe(false)
    expect(() => policy.assertAllowed('gemini', 'gemini-4-carbon')).toThrowError(/Free Mode is on.*gemini-3.8-flash/s)
    expect(() => policy.assertAllowed('openai', 'gpt-6-luna')).toThrowError(/No verified free API model/)
    expect(new FreeModelPolicy(false).isAllowed('openai', 'gpt-6-luna')).toBe(true)
  })
})

// ---------- Document IR ----------

describe('document IR parser', () => {
  it('parses the markdown dialect into typed blocks', () => {
    const ir = parseDocument(
      [
        '# Title',
        'Text with $a^2 + b^2 = c^2$ and **bold $x$** and [[unclear: maybe]].',
        '$$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$',
        ':::theorem Pythagoras',
        'In a right triangle:',
        '- $c$ is the hypotenuse',
        ':::',
        ':::proof',
        'Left as an exercise.',
        ':::',
        '| a | b |\n|---|---|\n| 1 | $x_1$ |'
      ].join('\n\n')
    )
    expect(ir.blocks.map((block) => block.type)).toEqual(['heading', 'paragraph', 'math', 'callout', 'callout', 'table'])
    const paragraph = ir.blocks[1]
    expect(paragraph.type === 'paragraph' && paragraph.children.map((node) => node.type)).toEqual(['text', 'math', 'text', 'strong', 'text', 'marker', 'text'])
    const theorem = ir.blocks[3]
    expect(theorem.type === 'callout' && theorem.kind === 'theorem' && theorem.title).toBe('Pythagoras')
    expect(theorem.type === 'callout' && theorem.children.map((block) => block.type)).toEqual(['paragraph', 'list'])
    expect(ir.blocks[4].type === 'callout' && ir.blocks[4].title).toBeNull()
    expect(firstHeading(ir)).toBe('Title')
    expect(collectInline(ir).filter((node) => node.type === 'math')).toHaveLength(3)
  })

  it('does not mistake prices for math and tolerates unterminated blocks', () => {
    const ir = parseDocument('It costs $5 and $10 today.\n\n:::note\nOpen block')
    expect(ir.blocks[0].type === 'paragraph' && inlineText(ir.blocks[0].children)).toBe('It costs $5 and $10 today.')
    expect(ir.blocks[1].type).toBe('callout')
  })
})

describe('content checks', () => {
  it('validates LaTeX and finds characters that would print as boxes', () => {
    expect(isValidLatex('\\frac{a}{b}').ok).toBe(true)
    expect(isValidLatex('\\frac{a').ok).toBe(false)
    const checks = checkPageContent('p1', 'Bad \uFFFD char, $\\frac{1$ and [[unclear: x]]\n\n:::ai-suggestion\nAdded\n:::')
    expect(checks.map((check) => check.kind).sort()).toEqual(['ai_suggestion', 'invalid_math', 'replacement_char', 'review_marker'])
    expect(checkPageContent('p2', '   ')[0].kind).toBe('empty_page')
    expect(checkPageContent('p3', '# Clean\n\n$x^2$')).toEqual([])
  })
})

// ---------- Ordering and gaps ----------

const analysis = (partial: Partial<PageAnalysis>): PageAnalysis => ({
  detectedPageNumber: null,
  topic: 'topic',
  headings: [],
  firstWords: '',
  lastWords: '',
  startsMidSentence: false,
  endsMidSentence: false,
  contentKinds: ['text'],
  referencesEarlier: [],
  summary: '',
  sourceHash: 'h',
  model: 'm',
  analyzedAt: 0,
  ...partial
})
const pages = (...entries: [string, Partial<PageAnalysis>, boolean?][]): AnalyzedPage[] =>
  entries.map(([id, partial, locked], index) => ({ id, position: index, importIndex: index, locked: !!locked, analysis: analysis(partial) }))

describe('page ordering', () => {
  it('parses the AI order, appending forgotten pages and dropping duplicates', () => {
    const parsed = parseDocumentAnalysisOutput(
      { subject: 'Algebra', outline: ['Groups'], order: [{ page: 'P3', confidence: 'high', reason: 'intro' }, { page: 'P1' }, { page: 'P3' }, { page: 'P9' }], gaps: [{ after: 'P3', before: 'P1', description: 'A definition is missing', severity: 'likely' }], overallConfidence: 'medium' },
      pages(['a', {}], ['b', {}], ['c', {}])
    )
    expect(parsed.proposal.map((entry) => [entry.pageId, entry.confidence])).toEqual([
      ['c', 'high'],
      ['a', 'low'],
      ['b', 'low']
    ])
    expect(parsed.proposal[2].reason).toContain('Not placed')
    expect(parsed.gaps).toEqual([{ afterPageId: 'c', beforePageId: 'a', severity: 'likely', description: 'A definition is missing', evidence: '', suspectedTopic: null }])
    expect(parsed.subject).toBe('Algebra')
    expect(() => parseDocumentAnalysisOutput('nope', [])).toThrowError()
  })

  it('trusts complete handwritten page numbers and reports numbering gaps', () => {
    const set = pages(['a', { detectedPageNumber: 4 }], ['b', { detectedPageNumber: 1 }], ['c', { detectedPageNumber: 2 }])
    const parsed = applyDetectedNumbers(set, parseDocumentAnalysisOutput({ order: [{ page: 'P1' }, { page: 'P2' }, { page: 'P3' }], overallConfidence: 'low' }, set))
    expect(parsed.proposal.map((entry) => entry.pageId)).toEqual(['b', 'c', 'a'])
    expect(parsed.proposal.every((entry) => entry.confidence === 'high')).toBe(true)
    expect(parsed.overallConfidence).toBe('high')
    expect(parsed.gaps).toHaveLength(1)
    expect(parsed.gaps[0]).toMatchObject({ afterPageId: 'c', beforePageId: 'a', severity: 'likely' })
    expect(parsed.gaps[0].evidence).toContain('jump from 2 to 4')
    // Incomplete numbering changes nothing.
    const partial = pages(['a', { detectedPageNumber: 2 }], ['b', {}])
    const untouched = parseDocumentAnalysisOutput({ order: [{ page: 'P1' }, { page: 'P2' }] }, partial)
    expect(applyDetectedNumbers(partial, untouched)).toBe(untouched)
  })

  it('applies a proposal while locked pages keep their position', () => {
    const proposal = [
      { pageId: 'c', position: 0, confidence: 'high' as const, reason: '' },
      { pageId: 'b', position: 1, confidence: 'low' as const, reason: '' },
      { pageId: 'a', position: 2, confidence: 'medium' as const, reason: '' }
    ]
    expect(reconcileOrder([{ id: 'a', locked: false }, { id: 'b', locked: false }, { id: 'c', locked: false }], proposal)).toEqual(['c', 'b', 'a'])
    expect(reconcileOrder([{ id: 'a', locked: true }, { id: 'b', locked: false }, { id: 'c', locked: false }], proposal)).toEqual(['a', 'c', 'b'])
    expect(reconcileOrder([{ id: 'a', locked: false }, { id: 'b', locked: false }, { id: 'd', locked: false }], proposal)).toEqual(['b', 'a', 'd'])
    expect(proposalDiffers(['c', 'b', 'a'], proposal)).toBe(false)
    expect(proposalDiffers(['a', 'b', 'c'], proposal)).toBe(true)
    expect([...flagUncertainPages(['a', 'b', 'c'], proposal)].sort()).toEqual(['a', 'b', 'c'])
    expect([...flagUncertainPages(['c', 'a', 'b'], proposal)]).toEqual(['b'])
  })

  it('hashes the analysis inputs so rotation or new pages make the result stale', () => {
    const a = analysisInputHash([{ id: 'p', analysis: analysis({ sourceHash: pageSourceHash('abc', 0) }) }])
    const rotated = analysisInputHash([{ id: 'p', analysis: analysis({ sourceHash: pageSourceHash('abc', 90) }) }])
    expect(a).not.toBe(rotated)
    expect(a).not.toBe(analysisInputHash([{ id: 'p', analysis: analysis({ sourceHash: pageSourceHash('abc', 0) }) }, { id: 'q', analysis: null }]))
    const page = parsePageAnalysisOutput({ detectedPageNumber: '12', topic: 'Limits', contentKinds: ['math', 'bogus'], endsMidSentence: true }, 'hash', 'model')
    expect(page).toMatchObject({ detectedPageNumber: 12, topic: 'Limits', contentKinds: ['math'], endsMidSentence: true, sourceHash: 'hash' })
  })
})

describe('pipeline prompts', () => {
  it('asks for JSON page descriptions and reasons about locked pages', () => {
    const page = buildPageAnalysisPrompt({ documentTitle: 'Calc', language: 'en', documentKind: 'math_science' })
    expect(page.outputFormat).toContain('detectedPageNumber')
    expect(page.full).toContain('mathematics or science')
    const document = buildDocumentAnalysisPrompt({
      documentTitle: 'Calc',
      pages: [
        { label: 'P1', importIndex: 0, currentPosition: 0, locked: true, analysis: analysis({ topic: 'Limits', lastWords: 'we obtain', endsMidSentence: true }) },
        { label: 'P2', importIndex: 1, currentPosition: 1, locked: false, analysis: analysis({ topic: 'Derivatives', detectedPageNumber: 7 }) }
      ]
    })
    expect(document.full).toContain('P1 (imported #1, currently position 1, LOCKED by user)')
    expect(document.full).toContain('page number on page: 7')
    expect(document.full).toContain('(mid-sentence)')
    expect(document.system).toContain('teachers skip steps')
    const gap = buildGapSuggestionPrompt({ documentTitle: 'Calc', subject: 'Analysis', description: 'd', evidence: 'e', suspectedTopic: 'chain rule', beforeExcerpt: 'end', afterExcerpt: 'start' })
    expect(gap.system).toContain('not in the original')
    expect(gap.full).toContain('chain rule')
    const extraction = buildNotesPrompt({
      documentTitle: 'Calc',
      language: 'auto',
      pageNumber: 2,
      totalPages: 3,
      options: { mode: 'clean', documentKind: 'general', customInstructions: '', marginNotes: false, redrawDiagrams: false },
      context: { subject: 'Analysis', outline: ['Limits', 'Derivatives'], previous: analysis({ lastWords: 'so that', endsMidSentence: true }), next: analysis({ firstWords: 'Theorem 2' }) }
    })
    expect(extraction.full).toContain('Subject of the whole document: Analysis')
    expect(extraction.full).toContain('Limits › Derivatives')
    expect(extraction.full).toContain('continue it directly')
    expect(extraction.full).toContain('Next page starts with: "Theorem 2"')
  })
})

// ---------- Word export ----------

describe('Word export', () => {
  it('converts the LaTeX subset to native equations and readable Unicode', () => {
    expect(latexToUnicode('\\alpha \\le \\beta_1^2')).toBe('α≤β_1^2')
    expect(latexToUnicode('\\frac{a}{b} + \\sqrt{2}')).toBe('(a)/(b)+√(2)')
    expect(latexToUnicode('\\mathbb{R}^n \\to \\infty')).toBe('ℝ^n→∞')
    const fraction = latexToOmml('\\frac{n(n+1)}{2}')
    expect(fraction[0]).toBeInstanceOf(MathFraction)
    const script = latexToOmml('x_i^2')
    expect(script[0]).toBeInstanceOf(MathSubSuperScript)
    expect(latexToOmml('')[0]).toBeInstanceOf(MathRun)
    expect(latexToOmml('\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}').length).toBeGreaterThan(0)
  })

  it('produces an editable document with styles, lists, tables, callouts and equations', async () => {
    const ir = parseDocument(
      ['# Operating Systems', '## Scheduling', 'The quantum $q$ satisfies $$q = \\frac{T}{n}$$', '- First\n- Second', '1. One\n2. Two', ':::definition Quantum\nTime slice.\n:::', ':::ai-suggestion\nGuess\n:::', '| a | b |\n|---|---|\n| 1 | 2 |'].join('\n\n')
    )
    const buffer = await buildDocx(ir, { ...DEFAULT_PDF_SETTINGS, title: 'OS', author: 'Zali', coverPage: true, numberEquations: true }, { title: 'OS', author: 'Zali', date: 'today' })
    expect(buffer.subarray(0, 2).toString()).toBe('PK')
    const xml = readZipEntry(buffer, 'word/document.xml')
    expect(xml).toContain('w:val="Heading1"')
    expect(xml).toContain('w:val="Heading2"')
    expect(xml).toContain('<m:oMath>')
    expect(xml).toContain('<m:f>')
    expect(xml).toContain('<w:numPr>')
    expect(xml).toContain('<w:tbl>')
    expect(xml).toContain('Definition — Quantum')
    expect(xml).toContain('AI Suggested Reconstruction — NOT PRESENT IN ORIGINAL SOURCE')
    expect(xml).toContain('<w:caps/>')
    expect(xml).toContain('<w:br w:type="page"/>')
    expect(xml).toContain('Operating Systems')
    expect(xml).not.toContain('<w:drawing>')
    const footer = readZipEntry(buffer, 'word/footer1.xml')
    expect(footer).toContain('PAGE')
    const styles = readZipEntry(buffer, 'word/styles.xml')
    expect(styles).toContain('Cambria')
  })
})
