// Explicit activation only. No URL, credential or service role is shipped to Vite.
import { readFile, writeFile, copyFile } from 'node:fs/promises'

const [target] = process.argv.slice(2)
if (target === '--local') {
  await copyFile('deployment/patamesh.json', 'public/patamesh.json')
  console.log('Local API enabled. Run FastAPI on 127.0.0.1:8000, then npm run dev.')
} else if (target === '--demo') {
  await writeFile('public/patamesh.json', '{\n  "sources": {}\n}\n')
  console.log('Unconfigured, labeled demo preview.')
} else {
  if (!/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(target || ''))
    throw Error('Pass the exact HTTPS Render service origin, --local or --demo.')
  const metadata = await fetch(`${target}/v1/health`, {
    signal: AbortSignal.timeout(90000),
    redirect: 'error',
  })
  if (!metadata.ok || !((await metadata.json()).graph_revision > 0))
    throw Error('Publish a working graph before activation.')
  const project = JSON.parse(await readFile('vercel.json', 'utf8'))
  project.rewrites.find((r) => r.source === '/v1/:path*').destination = target + '/v1/:path*'
  await writeFile('vercel.json', JSON.stringify(project, null, 2) + '\n')
  await copyFile('deployment/patamesh.json', 'public/patamesh.json')
  console.log('Staged same-origin routing. Run npm run build and validate a Vercel preview before promotion.')
}
