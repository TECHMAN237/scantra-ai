// Runs electron-vite with a clean environment.
// Terminals inside VS Code export ELECTRON_RUN_AS_NODE=1, which makes Electron start as plain Node
// and the application window never opens. Removing it here makes `npm run dev` work everywhere.
import { spawn } from 'node:child_process'
import { join } from 'node:path'

const cli = join(import.meta.dirname, '..', 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit', env })
child.on('exit', (code) => process.exit(code ?? 0))
