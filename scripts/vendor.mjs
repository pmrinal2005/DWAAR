import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { build, transform } from 'esbuild'

const dir = 'public/vendor/'
const libs = {
  'maplibre-gl.js': 'maplibre-gl/dist/maplibre-gl.js',
  'maplibre-gl.css': 'maplibre-gl/dist/maplibre-gl.css',
  'supabase.js': '@supabase/supabase-js/dist/umd/supabase.js',
  'papaparse.min.js': 'papaparse/papaparse.min.js',
  'maplibre-license.txt': 'maplibre-gl/dist/LICENSE.txt',
  'vector-license.txt': '@mapbox/vector-tile/LICENSE.txt',
  'pbf-license.txt': 'pbf/LICENSE',
}
await Promise.all(Object.entries(libs).map(([out, source]) => copyFile('node_modules/' + source, dir + out)))
const qr = await Promise.all(
  ['qrcode.js', 'qrcode_UTF8.js'].map((file) => readFile('node_modules/qrcode-generator/dist/' + file, 'utf8')),
)
const header = qr[0].split('\n').slice(0, 13).join('\n')
const { code } = await transform(qr.join('\n'), { minify: true })
await writeFile(dir + 'qr.js', header + '\n' + code)
await build({
  stdin: {
    contents: `import {VectorTile} from '@mapbox/vector-tile';import Pbf from 'pbf';export const read=b=>new VectorTile(new Pbf(b));`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'iife',
  minify: true,
  globalName: 'pmVector',
  outfile: dir + 'vector.js',
})
