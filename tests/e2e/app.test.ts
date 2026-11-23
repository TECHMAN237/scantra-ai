import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import { mkdirSync, mkdtempSync, writeFileSync, readdirSync, readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { makeImage } from '../helpers'

/** Number of pages of a PDF produced by Chromium (counts page objects). */
const countPdfPages = (pdf: Buffer): number => (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length

/**
 * Drives the built application through its real window. No AI key is configured, so this covers
 * everything up to (and around) the provider call; the provider adapters are covered by unit tests.
 * Run with: npm run test:e2e
 */
const root = resolve(import.meta.dirname, '../..')
const tmp = resolve(import.meta.dirname, '../.tmp')
let app: ElectronApplication
let page: Page
let userData: string
let shots: string
let images: string[]

const shot = (name: string) => page.screenshot({ path: join(shots, `${name}.png`) })

beforeAll(async () => {
  mkdirSync(tmp, { recursive: true })
  userData = mkdtempSync(join(tmp, 'e2e-'))
  shots = join(tmp, 'screens')
  mkdirSync(shots, { recursive: true })
  images = []
  for (const seed of ['alpha', 'bravo', 'charlie']) {
    const file = join(userData, `${seed}.jpg`)
    writeFileSync(file, await makeImage(seed))
    images.push(file)
  }
  writeFileSync(join(userData, 'not-an-image.jpg'), 'this is plain text pretending to be a picture')
  // Terminals inside VS Code export ELECTRON_RUN_AS_NODE, which would make Electron behave like plain Node.
  const { ELECTRON_RUN_AS_NODE: _ignored, ...env } = process.env as Record<string, string>
  app = await electron.launch({
    args: [root],
    env: { ...env, SCANTRA_USER_DATA: join(userData, 'profile'), ELECTRON_RENDERER_URL: '' }
  })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.setViewportSize({ width: 1360, height: 860 }).catch(() => undefined)
})

afterAll(async () => {
  await app?.close()
})

describe('Scantra AI desktop application', () => {
  it('starts with a locked-down renderer and an empty, honest dashboard', async () => {
    await expect.poll(() => page.getByText('Scantra AI').first().isVisible()).toBe(true)
    const exposure = await page.evaluate(() => ({
      require: typeof (window as unknown as { require?: unknown }).require,
      process: typeof (window as unknown as { process?: unknown }).process,
      bridge: Object.keys((window as unknown as { scantra: object }).scantra).sort()
    }))
    expect(exposure).toEqual({ require: 'undefined', process: 'undefined', bridge: ['call', 'onEvent'] })
    const rejected = await page.evaluate(() =>
      (window as unknown as { scantra: { call: Record<string, (input: unknown) => Promise<{ ok: boolean; error?: { code: string } }>> } }).scantra.call['notes.get']({ id: 42 })
    )
    expect(rejected).toMatchObject({ ok: false, error: { code: 'VALIDATION' } })
    await shot('01-overview-empty')
  })

  it('creates a document, imports pages, rejects an invalid file and flags a duplicate', async () => {
    await page.getByRole('link', { name: 'Documents' }).click()
    await page.getByRole('button', { name: 'New document' }).first().click()
    await page.getByLabel('Document title').fill('Operating Systems')
    await page.getByRole('button', { name: 'Create and import pages' }).click()
    await page.getByText('Import the pages of your notes').waitFor()
    await page.locator('input[type=file]').first().setInputFiles([...images, images[0], join(userData, 'not-an-image.jpg')])
    await page.getByText(/4 pages . drag to reorder/).waitFor({ timeout: 30_000 })
    await expect.poll(() => page.getByText('could not be imported').first().isVisible()).toBe(true)
    expect(await page.getByText('Duplicate?').count()).toBe(1)
    await shot('02-pages')
  })

  it('offers analysis and ordering only with an AI provider, and never reorders by itself', async () => {
    await page.getByRole('button', { name: /Analyse & order$/ }).click()
    const analyse = page.getByRole('button', { name: /Analyse pages & propose order/ })
    await analyse.waitFor()
    expect(await analyse.isDisabled()).toBe(true)
    await page.getByText(/AI provider|not configured/i).first().waitFor()
    await shot('02b-order')
  })

  it('shows the exact prompt for the selected mode and refuses to process without an AI provider', async () => {
    await page.getByRole('button', { name: /\bProcess$/ }).click()
    await page.getByText('No AI provider is configured.').waitFor()
    await page.getByRole('radio', { name: /Faithful transcription/ }).or(page.getByText('Faithful transcription').first()).first().click()
    await expect.poll(() => page.getByText(/page 1 of 4/i).first().isVisible()).toBe(true)
    await page.getByLabel('Custom instructions').first().fill('Preserve all mathematical formulas.')
    await expect.poll(() => page.locator('pre', { hasText: 'Preserve all mathematical formulas.' }).count()).toBeGreaterThan(0)
    expect(await page.getByRole('button', { name: /^Process 4 pages/ }).isDisabled()).toBe(true)
    await page.getByRole('button', { name: 'Save instructions' }).first().click()
    await page.getByRole('button', { name: 'View AI prompt' }).click()
    await page.getByText('Faithful transcription').first().waitFor()
    await page.keyboard.press('Escape')
    await shot('03-process')
  })

  it('lets the user write, format and add an equation, then generates PDF and Word versions', async () => {
    await page.getByRole('button', { name: /Review & edit/ }).click()
    await page.getByRole('button', { name: 'Write manually' }).click()
    const editor = page.locator('.prose-editor')
    await editor.waitFor()
    await editor.click()
    await page.keyboard.type('Operating systems')
    await page.getByRole('button', { name: 'Title', exact: true }).click()
    await page.keyboard.press('Enter')
    await page.keyboard.type('An operating system manages [[unclear: hardware]] resources.')
    await page.getByRole('button', { name: /Equation/ }).first().click()
    await expect.poll(() => page.locator('.prose-editor .katex').count()).toBeGreaterThan(0)
    await page.getByText('Saved', { exact: true }).waitFor({ timeout: 10_000 })
    expect(await page.locator('.prose-editor h1').innerText()).toBe('Operating systems')
    expect(await page.locator('.review-marker').count()).toBe(1)
    await shot('04-review')

    await page.getByRole('button', { name: /\bExport$/ }).first().click()
    await page.locator('canvas').first().waitFor({ timeout: 60_000 })
    await page.getByRole('button', { name: /^Generate PDF$/ }).click()
    await page.getByText('v1', { exact: true }).waitFor({ timeout: 60_000 })
    await page.getByText('Word (.docx)').first().click()
    await page.getByRole('button', { name: /^Generate Word$/ }).click()
    await page.getByText('v2', { exact: true }).waitFor({ timeout: 60_000 })
    await shot('05-export')

    const versions = join(userData, 'profile', 'ScantraAI', 'documents', 'notes')
    const [documentId] = readdirSync(versions)
    expect(readdirSync(join(versions, documentId, 'pdf-versions'))).toEqual(['v1.pdf'])
    expect(readdirSync(join(versions, documentId, 'docx-versions'))).toEqual(['v2.docx'])
    const pdf = readFileSync(join(versions, documentId, 'pdf-versions', 'v1.pdf'))
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    expect(countPdfPages(pdf)).toBeGreaterThanOrEqual(1)
    expect(readFileSync(join(versions, documentId, 'docx-versions', 'v2.docx')).subarray(0, 2).toString()).toBe('PK')
    const content = await page.evaluate(
      async (id) => (await (window as unknown as { scantra: { call: Record<string, (input: unknown) => Promise<{ data: { content: string | null }[] }>> } }).scantra.call['notes.pages']({ documentId: id })).data[0].content,
      documentId
    )
    expect(content).toContain('# Operating systems\n\nAn operating system manages [[unclear: hardware]] resources.')
    expect(content).toContain('$$\nx^2\n$$')
  })

  it('builds an extraction project: schema, form import, manual record, correction and CSV export', async () => {
    await page.locator('aside').getByRole('link', { name: 'Projects', exact: true }).click()
    await page.getByRole('button', { name: 'New project' }).first().click()
    await page.getByLabel('Name').fill('Field Survey')
    await page.getByRole('button', { name: 'Create project' }).click()
    await page.getByRole('button', { name: /Add (the first )?field/ }).first().click()
    await page.getByLabel('Label').first().fill('Full name')
    await expect.poll(() => page.getByLabel('Identifier').first().inputValue()).toBe('full_name')
    await page.getByRole('button', { name: 'Save schema' }).click()
    await expect.poll(() => page.getByRole('button', { name: 'Save schema' }).isDisabled(), { timeout: 10_000 }).toBe(true)
    await shot('06a-schema')

    await page.getByRole('tab', { name: /Forms/ }).click()
    await page.locator('input[type=file]').first().setInputFiles([images[0], images[1]])
    await page.getByText('bravo.jpg').first().waitFor({ timeout: 30_000 })
    await shot('06b-forms')

    await page.getByRole('tab', { name: /Records/ }).click()
    await page.getByRole('button', { name: 'Add record' }).first().click()
    const cell = page.getByRole('button', { name: /^Full name: empty/ }).first()
    await cell.waitFor({ timeout: 10_000 })
    await cell.click()
    await page.getByLabel('Full name', { exact: true }).fill('Zali Steeve')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: /^Full name: Zali Steeve/ }).first().waitFor({ timeout: 10_000 })
    await page.getByRole('button', { name: 'CSV', exact: true }).click()
    await page.getByText('CSV export created').waitFor({ timeout: 15_000 })
    await shot('06c-records')

    const exportsDir = join(userData, 'profile', 'ScantraAI', 'exports')
    const [csvFile] = readdirSync(exportsDir).filter((name) => name.endsWith('.csv'))
    expect(readFileSync(join(exportsDir, csvFile), 'utf8')).toContain('Full name\r\nZali Steeve')

    await page.getByRole('tab', { name: /Analytics/ }).click()
    await page.waitForTimeout(400)
    await shot('06d-analytics')
  })

  it('renders every other screen without errors', async () => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    for (const [name, label] of [['06-projects', 'Projects'], ['07-history', 'Processing History'], ['08-exports', 'Exports'], ['09-settings', 'Settings'], ['10-overview', 'Overview']] as const) {
      await page.locator('aside').getByRole('link', { name: label, exact: true }).click()
      await page.waitForTimeout(500)
      await shot(name)
    }
    expect(errors).toEqual([])
    expect(existsSync(join(userData, 'profile', 'ScantraAI', 'database', 'scantra.db'))).toBe(true)
  })
})
