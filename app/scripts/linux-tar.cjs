// Packs release/linux-unpacked into Stellaris-Lewd-Playset-Builder-<version>-linux.tar.gz with Linux file modes
// (Linux beta, 2026-11-24). electron-builder's own tar.gz, built on Windows, has no executable bits – the app would not
// start – and an AppImage cannot be built on Windows at all (mksquashfs). Plain ustar, gzip; no links in the folder.
const { readdirSync, statSync, readFileSync, writeFileSync, lstatSync } = require('node:fs')
const { join, relative } = require('node:path')
const { gzipSync } = require('node:zlib')

const app = join(__dirname, '..')
const version = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')).version
const src = join(app, 'release', 'linux-unpacked')
const top = `Stellaris-Lewd-Playset-Builder-${version}-linux`
const out = join(app, 'release', `${top}.tar.gz`)
// programs and libraries the system runs or loads (chrome-sandbox would also need root and the setuid bit – the README
// says how; without it Electron uses the kernel's user namespaces)
const EXEC = /^(stellaris-lewd-playset-builder|chrome-sandbox|chrome_crashpad_handler|start\.sh)$|\.so(\.\d+)*$|\.node$/

const blocks = []
const oct = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0'
function header(name, size, mode, type, mtime) {
  const h = Buffer.alloc(512)
  let base = name, prefix = ''
  if (Buffer.byteLength(name) > 100) {
    const cut = name.lastIndexOf('/', 155)
    prefix = name.slice(0, cut); base = name.slice(cut + 1)
    if (cut < 0 || Buffer.byteLength(base) > 100 || Buffer.byteLength(prefix) > 155) throw new Error(`path too long for ustar: ${name}`)
  }
  h.write(base, 0, 100, 'utf8')
  h.write(oct(mode, 8), 100); h.write(oct(0, 8), 108); h.write(oct(0, 8), 116)
  h.write(oct(size, 12), 124); h.write(oct(Math.floor(mtime / 1000), 12), 136)
  h.write('        ', 148); h.write(type, 156)
  h.write('ustar\0', 257); h.write('00', 263); h.write('root', 265); h.write('root', 297)
  h.write(prefix, 345, 155, 'utf8')
  let sum = 0; for (const b of h) sum += b
  h.write(oct(sum, 7) + ' ', 148)
  return h
}
function add(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = join(dir, e.name)
    const name = `${top}/${relative(src, p).split('\\').join('/')}`
    const st = lstatSync(p)
    if (st.isSymbolicLink()) throw new Error(`unexpected link: ${p}`)
    if (st.isDirectory()) { blocks.push(header(name + '/', 0, 0o755, '5', st.mtimeMs)); add(p); continue }
    const data = readFileSync(p)
    blocks.push(header(name, data.length, EXEC.test(e.name) ? 0o755 : 0o644, '0', st.mtimeMs), data)
    if (data.length % 512) blocks.push(Buffer.alloc(512 - (data.length % 512)))
  }
}
// a start script that falls back to --no-sandbox where the distribution blocks Electron's sandbox (Ubuntu 24.04's AppArmor
// rule for unprivileged user namespaces) – the app's window stays sandboxed by its own settings otherwise
const start = `#!/bin/sh
# Starts the Stellaris Lewd Playset Builder. If Electron's sandbox cannot start on this system, start it without.
here="$(dirname "$(readlink -f "$0")")"
"$here/stellaris-lewd-playset-builder" "$@" && exit 0
code=$?
echo "The app ended with $code – trying again with --no-sandbox (see README-LINUX.txt)." >&2
exec "$here/stellaris-lewd-playset-builder" --no-sandbox "$@"
`
writeFileSync(join(src, 'start.sh'), start)
writeFileSync(join(src, 'README-LINUX.txt'), readFileSync(join(app, 'resources', 'README-LINUX.txt')))
statSync(join(src, 'stellaris-lewd-playset-builder'))
blocks.push(header(`${top}/`, 0, 0o755, '5', Date.now()))
add(src)
blocks.push(Buffer.alloc(1024))
writeFileSync(out, gzipSync(Buffer.concat(blocks), { level: 9 }))
console.log(`${out}: ${(statSync(out).size / 1e6).toFixed(1)} MB`)
