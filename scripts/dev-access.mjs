// Sets the developer passphrase of Scantra AI builds.
//
//   npm run dev-access              asks for the passphrase (twice) and writes its hash to .env
//   npm run dev-access -- --remove  removes developer access from future builds
//
// Only a salted scrypt hash is written (MAIN_VITE_DEV_ACCESS in .env, which is git-ignored); electron-vite embeds it
// in the main-process bundle at build time. Rebuild the app afterwards. The format must stay in sync with
// src/core/application/developer-access.ts.
import { randomBytes, scryptSync } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const KEY = 'MAIN_VITE_DEV_ACCESS'
const COST = 16384

export function hashPassphrase(passphrase, salt = randomBytes(16)) {
  const hash = scryptSync(passphrase.normalize('NFKC'), salt, 32, { N: COST, r: 8, p: 1 })
  return `scrypt$${COST}$${salt.toString('base64')}$${hash.toString('base64')}`
}

/** Returns the .env text with the key set to `value`, or removed when `value` is null. Other lines are kept. */
export function updateEnv(text, value) {
  const lines = text.split(/\r?\n/).filter((line) => !line.startsWith(`${KEY}=`))
  while (lines.length && lines[lines.length - 1] === '') lines.pop()
  if (value !== null) lines.push(`${KEY}=${value}`)
  return lines.length ? `${lines.join('\n')}\n` : ''
}

/** Reads lines from stdin; on a terminal the typed characters are not echoed. */
function ask(rl, question) {
  return new Promise((resolveAnswer) => {
    const muted = process.stdin.isTTY
    if (muted) {
      rl.output.write(question)
      rl._writeToOutput = () => undefined
    }
    rl.question(muted ? '' : question, (answer) => {
      if (muted) {
        rl._writeToOutput = (text) => rl.output.write(text)
        rl.output.write('\n')
      }
      resolveAnswer(answer)
    })
  })
}

async function main() {
  const args = process.argv.slice(2)
  const envIndex = args.indexOf('--env')
  const envFile = envIndex !== -1 ? resolve(args[envIndex + 1]) : resolve(process.cwd(), '.env')
  const current = existsSync(envFile) ? readFileSync(envFile, 'utf8') : ''

  if (args.includes('--remove')) {
    writeFileSync(envFile, updateEnv(current, null))
    console.log(`Developer access removed from ${envFile}. Rebuild the app to apply it.`)
    return
  }

  let first
  let second
  if (process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    first = await ask(rl, 'Developer passphrase (12 characters or more): ')
    second = await ask(rl, 'Repeat it: ')
    rl.close()
  } else {
    // Piped input (scripts, tests): the first two lines.
    const chunks = []
    for await (const chunk of process.stdin) chunks.push(chunk)
    ;[first = '', second = ''] = Buffer.concat(chunks).toString('utf8').split(/\r?\n/)
  }
  if (first !== second) {
    console.error('The two passphrases differ. Nothing was changed.')
    process.exitCode = 1
    return
  }
  if (first.length < 12) {
    console.error('Use at least 12 characters. Nothing was changed.')
    process.exitCode = 1
    return
  }
  writeFileSync(envFile, updateEnv(current, hashPassphrase(first)))
  console.log(`Passphrase hash written to ${envFile} (${KEY}). Rebuild the app; then press Ctrl+Shift+D in Scantra AI to unlock.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
