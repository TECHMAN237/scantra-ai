/** Build-time variables injected by electron-vite into the main process (from .env, prefix MAIN_VITE_). */
interface ImportMetaEnv {
  /** scrypt hash of the developer passphrase, written by `npm run dev-access`. */
  readonly MAIN_VITE_DEV_ACCESS?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
