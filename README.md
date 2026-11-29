# Scantra AI

Scantra AI is a Windows desktop application that turns paper into usable digital content with multimodal AI:

- **Intelligent Notes** — photograph or scan handwritten pages, get a clean, structured, editable document and a professional PDF. Documents can be reopened later, extended with new pages, and regenerated; every PDF is kept as a version.
- **Intelligent Data Extraction** — define a questionnaire schema, import filled-in paper forms, extract the answers into validated records, review and correct them, then export to CSV or Excel.

Everything is stored locally. The only network traffic is the direct call to the AI provider you configure with your own API key.

## Features

| Area | What works |
| --- | --- |
| Notes | Create documents; import JPG/PNG/WEBP/PDF (drag & drop or file picker); thumbnails; drag-to-reorder; rotate; replace; remove; lock a page's position; exact and near-duplicate detection; insert pages at the start, end or after any page |
| Convert a scan | Whole-document academic transformation of a scanned course as ONE job: pages read and reconstructed in file order with a shared document context, every exercise verified independently, the document assembled (content cut by page breaks joined again, cover, table of contents) and one validated PDF stored; one global, monotonic percentage from the backend job; resumable without repeating finished pages |
| Document intelligence | Per-page analysis (topic, headings, start/end, written page number, what the page relies on); document analysis that proposes a reading order with a confidence per page and flags possible gaps; proposed order applied only on request, locked pages kept in place; gap alerts with "suggest reconstruction" whose output is clearly labelled as AI-written and inserted only after confirmation |
| AI processing | Four processing modes (faithful / clean & format / structure & organise / enhanced learning notes); document kind; live preview of the exact prompts of every stage; custom instructions (saved per document); per-page or whole-document processing; results cached by image hash so unchanged pages are never re-sent |
| Mathematics | Formulas are extracted as LaTeX (`$…$`, `$$…$$`), rendered with KaTeX in the editor and the PDF, converted to native Word equations in DOCX; unreadable formulas are marked `[[unclear: …]]` instead of guessed; unparseable LaTeX is detected before export |
| Review | Original image and transcription side by side; rich text editor (headings, lists, bold/italic, equations, definition/theorem/example/proof/note blocks, undo/redo, find) with auto-save; uncertain passages highlighted; restore the AI's original text |
| Export | PDF (Chromium typesetting, four themes, header/footer, page numbers, cover, equation numbering) and editable Word (.docx) with real heading/list/table styles and OMML equations; pre-export checks (replacement characters, invalid math, uncertain passages, AI-suggested blocks); preview with page navigation and zoom; version history |
| Data extraction | Projects; schema builder (8 field types, required flag, options); form import (images, multi-page PDFs, images combined into one form); structured AI extraction restricted to the schema; deterministic validation (Valid / Needs review / Missing / Invalid); editable records table with search, filter, sort and source viewer; analytics; CSV and XLSX export |
| Management | Processing queue with cancel/retry and error details; exports registry (open, reveal, export again, delete); dashboard built from real data |
| Settings | Gemini and OpenAI keys, connection test; **Free Mode** with a verified free-model registry (sources and verification dates shown), automatic best-free-model selection; storage location and usage; theme and defaults; about |

## Tech stack

Electron · React 19 · TypeScript · Vite (electron-vite) · Tailwind CSS v4 · Radix UI primitives · Lucide icons · TanStack Query · Tiptap · KaTeX · pdf.js · SQLite (libSQL) with Drizzle ORM and SQL migrations · sharp · Chromium `printToPDF` · docx · ExcelJS · Vitest · Playwright (Electron) · electron-builder.

**Why libSQL instead of better-sqlite3?** libSQL is a file-compatible SQLite engine whose Node binding uses N-API, so the same binary runs in Electron and in plain Node (tests) with no native rebuild step. The database file is a standard SQLite file.

## Architecture

```
src/
  shared/          Types, constants, error model, and the IPC contract (zod schemas) used by both sides
  core/
    document/      Document IR: Markdown dialect parser (math, markers, semantic blocks) and pre-export checks
    notes/         Pure rules: content normalisation, duplicate detection, ordering/gap logic (ordering.ts)
    extraction/    Pure rules: schema validation, value coercion, field statuses, analytics, CSV
    processing/    Prompt builders for every stage — also imported by the UI for the live preview
    application/   Services: settings (+ free-model gate), job queue, notes, notes pipeline, extraction, exports
  infrastructure/
    database/      Drizzle schema, client, migrations runner
    storage/       FileStore (path-confined), file validation, image inspection (sharp)
    ai/            AIProvider interface, Gemini/OpenAI adapters, verified free-model registry, Free Mode policy
    pdf/           Document IR → HTML (KaTeX, theme presets); printed to PDF by Chromium in the main process
    export/        Word (.docx) writer with LaTeX → OMML conversion; Excel writer
  main/            Electron main: bootstrap, window, security, IPC handlers, PDF printer
  preload/         The only bridge to the renderer
  renderer/        React application (features/, components/, layouts/, lib/)
drizzle/           Generated SQL migrations
tests/             unit/, integration/, e2e/
```

Key decisions:

- **Layering.** Business logic lives in `core/` and never imports Electron. The main process only wires services to IPC. The whole backend therefore runs under Vitest with a mock AI provider.
- **Closed IPC contract.** `src/shared/ipc.ts` lists every operation the UI may request, each with a zod schema. The preload exposes one function per channel (no generic `invoke`). The main process checks the sender, validates the payload and returns user-safe errors — never stack traces.
- **Files never travel as paths.** The UI reads the files the user picked and sends their bytes; the main process validates the real file type (magic bytes), size and decodability, then stores them. Images are displayed through the `scantra-media://` protocol, addressed by database id.
- **Provider independence.** Modules call `AIProvider` (`getAvailableModels`, `validateConfiguration`, `testConnection`, `processImage`, `processDocument`, `generateStructuredOutput`).
- **Free Mode is enforced in the service layer.** `SettingsService.requireActive()` is the single gate every job passes. With Free Mode on it resolves the model (auto-select → best verified free model) and `FreeModelPolicy.assertAllowed()` rejects anything outside `src/infrastructure/ai/free-models.ts`. There is no fallback path to another model: a blocked or exhausted model fails the task with an explanation.
- **Content model.** Page content is Markdown extended with LaTeX math, `[[unclear: …]]`/`[[review: …]]` markers and `:::definition|theorem|example|proof|note|warning|margin|ai-suggestion` blocks. `:::margin` closes a page with the summary of the annotations written in its margins (optional, on by default). Diagrams are redrawn by the AI as fenced ` ```svg ` blocks (option "Redraw diagrams", on by default); `core/document/svg.ts` rebuilds every SVG from an allowlist before use, the PDF and the editor draw it through an `<img>`, and Word receives a PNG rendered by sharp. `core/document/ir.ts` parses it into a typed IR that the PDF, Word and editor renderers all consume.
- **Pipeline and caching.** Page analysis is cached by a hash of the image and its rotation; the document analysis records the hash of its inputs and is reported as stale when pages change; extraction reuses analyses, so adding a page to an existing document sends only that page.
- **Nothing is silently destroyed.** Originals are write-once. Replacing a page moves the old image to `replaced/`. Each PDF generation is a new version. Failed jobs keep their inputs and can be retried. Deletions require confirmation.
- **Honest AI output.** Prompts forbid invention; unreadable passages come back as `[[unclear: …]]` / `[[review: …]]`, are highlighted in the editor and counted before PDF generation. Extraction output is restricted to the schema and re-validated deterministically; model confidence is treated as indicative only.

### Security

`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP in production, navigation and new windows blocked, all permission requests denied, IPC sender verification, schema validation on every call, path-traversal-proof storage, CSV formula-injection neutralised.

### Academic transformation engine (Convert a scan)

- **Instruction.** `src/core/processing/academic-instruction.ts` holds the single, versioned system instruction (`ACADEMIC_INSTRUCTION_VERSION`, recorded with every generated document) and the verification instruction. It is used by the "Academic reconstruction" processing mode, which "Convert a scan" uses by default.
- **One job.** `notes.convert` queues one `transform-document` job (`NotesPipeline.runTransform`):
  1. *Preparation* — the source pages are checked (missing or empty pages stop the job with an explanation).
  2. *Reading and reconstruction* — pages are sent one by one, in order; each prompt carries the document context built from the pages already reconstructed (`core/notes/assemble.ts`: sections so far, definitions already given, the end of the previous page, a sentence or block left open). A page the model cannot read becomes a visible `[[review: …]]` section instead of failing the document.
  3. *Verification* — every exercise (`:::exercise` / `:::solution` as written / `:::correction`) is checked again in text-only batches; the original solution is never overwritten, the verified solution and the explanation of the error are written next to it.
  4. *Structuring* — pages are assembled (a sentence or a "(continued)" block cut by a page break is joined, heading levels normalised); cover and table of contents are enabled.
  5. *PDF* — rendered, validated (every page's content present, every section laid out, a complete PDF with pages), stored and read back. Only then does the job complete.
- **Progress.** The job row (stage + progress) is the source of truth: `TRANSFORM_STAGES` in `src/shared/constants.ts` gives each stage its share of the bar (5 / 50 / 20 / 15 / 10 %), progress inside a stage comes from completed work, it never decreases, and 100% is set only when the job completes. Job events refresh the screen immediately; polling every second is the fallback, so the screen recovers its state after navigating away or restarting.
- **Recovery.** Retries and resumes reuse every page already reconstructed and every exercise already verified, so no request is sent twice for finished work. A second request while a transformation runs is ignored.

### System prompts and developer access

Prompts are built only in the main process (`src/core/processing`); the renderer receives previews through `prompts.notes` / `prompts.extraction` with the system instructions removed, so they are neither shown in the app nor part of the renderer bundle. Developer access shows them again (in a Settings › Developer tab and in every prompt preview):

1. `npm run dev-access` asks for a passphrase and writes only its salted scrypt hash to `.env` (`MAIN_VITE_DEV_ACCESS`, git-ignored). `npm run dev-access -- --remove` removes it.
2. Rebuild (`npm run build` / `npm run package`). Builds made without the hash have no developer access at all.
3. In the app, press **Ctrl+Shift+D** and enter the passphrase. Access lasts until you lock it or close the app.

Limit: this hides the prompts from users of the app, not from someone who unpacks the installed files — the main-process bundle still contains them, as any desktop app must to send them. Keeping them truly secret requires sending requests through a server you control.

## Getting started

Requirements: Windows 10/11, Node.js 20 or newer.

```bash
npm install
npm run dev        # start the app with hot reload
```

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development mode |
| `npm run build` | Production build into `out/` |
| `npm start` | Run the production build |
| `npm run typecheck` | TypeScript checks (main and renderer) |
| `npm test` | Unit and integration tests (no API key needed) |
| `npm run test:e2e` | Builds, launches the real app and drives it with Playwright |
| `npm run db:generate` | Generate a migration after editing `src/infrastructure/database/schema.ts` |
| `npm run package` | Build the Windows installer into `dist/` |

## AI configuration

1. Open **Settings › AI Configuration**.
2. Paste an API key for **Google Gemini** (create one in Google AI Studio) and click **Save key**. OpenAI keys are accepted too, but OpenAI has no free API model (see below).
3. Leave **Free Mode** and **auto-select** on: the best verified free model is used. Or turn auto-select off and pick a model from the list (weakest to strongest).
4. Click **Test connection**.

### Verified free models

Verified on 2026-11-18 against the official pages below. "Free" means the pricing page lists the model as *Free of charge* in its Free tier column; Google states that free-tier prompts and answers may be used to improve its products, and daily/per-minute quotas apply.

| Model | Tier | Status |
| --- | --- | --- |
| `gemini-4-hydrogen` | Best free available | stable |
| `gemini-3.8-flash` | Advanced | stable |
| `gemini-3.6-flash` | Advanced | stable |
| `gemini-3.5-flash-lite` | Standard | stable |
| `gemini-3-flash-preview` | Standard | preview |
| `gemini-3.1-flash-lite` | Basic | stable |
| `gemini-2.5-flash-lite` / `gemini-2.5-flash` / `gemini-2.5-pro` | legacy / deprecated | existing users only; 2.5 Flash and Pro are rerouted on 1 Dec 2026 |

Not free (never offered in Free Mode): `gemini-4-carbon`, `gemini-4-argon`, `gemini-3.1-pro-preview`, all image-generation models. **OpenAI**: every GPT model is billed per token; the "Free" usage tier on its rate-limit page is a spending cap, not free credit, so the app shows "No verified free API model is currently available for this provider and task."

Sources: `https://aistudio.google.com/docs/pricing`, `https://aistudio.google.com/docs/models` (+ each model's page), `https://aistudio.google.com/docs/rate-limits`, `https://developers.openai.com/api/docs/pricing`, `https://developers.openai.com/api/docs/guides/rate-limits`. The registry lives in `src/infrastructure/ai/free-models.ts`; update it by re-checking those pages and changing `verifiedAt`.

The key is encrypted with Windows credential protection (DPAPI, via Electron `safeStorage`) and stored in the local database. It is never sent to the renderer, shown in the prompt preview, or written to logs. If OS encryption is unavailable, the key is kept in memory for the session only and the app says so.

**Privacy.** When you process a page or a form, its image and the prompt are sent directly from your computer to the selected provider (Google or OpenAI) under your API key and their terms. Nothing goes through a Scantra server; there is none.

## Data locations

Default storage root: `%APPDATA%\Scantra AI\ScantraAI\` (changeable in **Settings › Storage**; data is copied, the old folder is kept).

```
ScantraAI/
  database/scantra.db
  documents/notes/<document-id>/
    original-pages/  thumbnails/  source-files/  replaced/  processed-content/  pdf-versions/  docx-versions/
  documents/extraction/<project-id>/
    forms/<form-id>/   results/
  exports/
  temp/
  logs/scantra.log
```

## Testing

`npm test` covers database initialisation and migrations, file validation and import, page ordering and insertion, duplicate detection, prompt generation for every stage, the free-model registry and policy (paid models rejected, unknown models never assumed free, auto-selection, no fallback on provider errors), provider configuration and connection testing, provider adapters against mocked HTTP, AI output parsing (page analysis, document analysis, extraction), the document IR parser, content checks (replacement characters, invalid LaTeX, markers), ordering with locked pages, handwritten page numbers and numbering gaps, the pipeline (caching, staleness, gap suggestions inserted only on request), the processing queue (failure, retry, backoff, cancellation, recovery), the HTML/PDF renderer, Word export (styles, lists, tables, OMML equations, page numbers) and CSV/Excel export. `npm run test:e2e` drives the real window, including real Chromium PDF generation.

## Known limitations

- The interface is in English only.
- Document analysis sends page *descriptions* (not images) in one request; very long documents (hundreds of pages) produce a long prompt.
- "Enhanced learning notes" works within a page; cross-page reorganisation is limited to the ordering step.
- Handwritten diagrams are flagged for review rather than reproduced. Matrices are exported to Word as linear text, not as a Word matrix object.
- OCR is not used; recognition quality is that of the selected multimodal model.
- The installer is not code-signed, so Windows SmartScreen will warn on first launch.

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| "No AI provider is configured" | Add a key **and** select a model in Settings › AI Configuration |
| "The AI provider rejected your API key" | Re-paste the key, check it belongs to the selected provider, test the connection |
| Quota or rate-limit errors | Wait and retry from Processing History, choose a lighter model, or check provider billing |
| A page fails repeatedly | Open it in the Review step, check the image is readable, rotate it upright in the Pages step, retry |
| App does not start | Check the storage folder is accessible; see `logs/scantra.log` |
| `npm run package` fails on symbolic links | Enable Windows Developer Mode or run the terminal as administrator once |
| `npm run package` fails with `spawn EPERM` | The antivirus was still scanning the freshly built files; run `npx electron-builder --win --x64` again |
| The window does not open from a VS Code terminal | Always start through `npm run dev` / `npm start`; they clear the `ELECTRON_RUN_AS_NODE` variable VS Code sets |
