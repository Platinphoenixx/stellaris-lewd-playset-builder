// Builds the portable app's uninstall exe (resources/portable-uninstall.nsi) next to the portable exe in release/, with
// the makensis electron-builder downloaded into its cache. Run by `npm run dist` after electron-builder.
const { execFileSync } = require('node:child_process')
const { existsSync, readdirSync } = require('node:fs')
const { join } = require('node:path')

const root = join(__dirname, '..')
const version = require(join(root, 'package.json')).version
const cache = process.env.ELECTRON_BUILDER_CACHE ?? join(process.env.LOCALAPPDATA ?? '', 'electron-builder', 'Cache')
const nsisDirs = existsSync(cache) ? readdirSync(cache).filter((d) => /^nsis-\d/.test(d)).sort() : []
let makensis
for (const d of nsisDirs.reverse()) {
  for (const sub of readdirSync(join(cache, d), { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const exe = join(cache, d, sub.name, 'Bin', 'makensis.exe')
    if (existsSync(exe)) { makensis = exe; break }
  }
  if (makensis) break
}
if (!makensis) { console.error('makensis.exe not found in electron-builder\'s cache – run electron-builder once first.'); process.exit(1) }
// NSIS takes four numbers; a pre-release suffix (0.4.2-dev.1) is dropped there
const numeric = version.replace(/[-+].*$/, '')
const out = join(root, 'release', `Stellaris-Lewd-Playset-Builder-${version}-portable-uninstall.exe`)
execFileSync(makensis, ['-V2', `-DVERSION=${numeric}`, `-DOUT=${out}`, `-DICON=${join(root, 'resources', 'icon.ico')}`, join(root, 'resources', 'portable-uninstall.nsi')], { stdio: 'inherit' })
console.log(`  • portable uninstaller  file=${out}`)
