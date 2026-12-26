import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// Serves the built site. Run: npm run build && npm start
const root = fileURLToPath(new URL('../dist', import.meta.url)), port = Number(process.env.PORT) || 8080
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2' }
createServer((req, res) => {
  let path
  try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname) } catch { res.statusCode = 400; return res.end() }
  const file = normalize(join(root, path === '/' ? 'index.html' : path))
  if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) { res.statusCode = 404; return res.end('Not found') }
  res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream')
  if (path.startsWith('/assets/')) res.setHeader('cache-control', 'public, max-age=31536000, immutable')
  createReadStream(file).pipe(res)
}).listen(port, () => console.log(`Fracture on http://localhost:${port}`))
