import { existsSync } from 'node:fs'
import { defineConfig, type Connect, type Plugin } from 'vite'

const api = (): Plugin => {
  const use = async (m: Connect.Server) => {
    if (existsSync('.env')) process.loadEnvFile('.env')
    const { ask } = await import('./server/ask.mjs')
    m.use('/api/ask', (req, res) => { ask(req, res).catch((e: unknown) => { console.error(e); res.statusCode = 500; res.end() }) })
  }
  return { name: 'ask', configureServer: s => use(s.middlewares), configurePreviewServer: s => use(s.middlewares) }
}
export default defineConfig({ server: { watch: { ignored: ['**/dist/**'] } }, plugins: [api()], worker: { format: 'es' }, optimizeDeps: { exclude: ['manifold-3d'] } })
