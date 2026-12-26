import { defineConfig } from 'vite'

export default defineConfig({ server: { watch: { ignored: ['**/dist/**'] } }, worker: { format: 'es' }, optimizeDeps: { exclude: ['manifold-3d'] } })
