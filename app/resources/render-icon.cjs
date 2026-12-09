// Renders resources/icon.svg to icon.png (512 px) and icon.ico (16–256 px, PNG entries) with Electron.
// Usage (in app/): npx electron resources/render-icon.cjs <absolute path of app/resources>
const { app, BrowserWindow } = require('electron')
const fs = require('fs'), path = require('path'), os = require('os')
const dir = process.argv[process.argv.length - 1]
app.whenReady().then(async () => {
  try {
    const html = path.join(os.tmpdir(), 'stlpb-icon.html')
    fs.writeFileSync(html, `<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden">${fs.readFileSync(path.join(dir, 'icon.svg'), 'utf8')}</body></html>`)
    const win = new BrowserWindow({ width: 512, height: 512, show: false, frame: false, transparent: true, useContentSize: true, webPreferences: { offscreen: true } })
    await win.loadFile(html)
    await new Promise((r) => setTimeout(r, 500))
    win.webContents.invalidate()
    await new Promise((r) => setTimeout(r, 300))
    const big = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 })
    win.destroy()
    fs.rmSync(html)
    const png = (s) => (s === 512 ? big : big.resize({ width: s, height: s, quality: 'best' })).toPNG()
    fs.writeFileSync(path.join(dir, 'icon.png'), png(512))
    const sizes = [16, 24, 32, 48, 64, 128, 256]
    const imgs = sizes.map(png)
    const head = Buffer.alloc(6 + 16 * sizes.length)
    head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4)
    let offset = head.length
    sizes.forEach((s, i) => {
      const b = 6 + 16 * i
      head.writeUInt8(s >= 256 ? 0 : s, b); head.writeUInt8(s >= 256 ? 0 : s, b + 1)
      head.writeUInt16LE(1, b + 4); head.writeUInt16LE(32, b + 6)
      head.writeUInt32LE(imgs[i].length, b + 8); head.writeUInt32LE(offset, b + 12)
      offset += imgs[i].length
    })
    fs.writeFileSync(path.join(dir, 'icon.ico'), Buffer.concat([head, ...imgs]))
    console.log('icon.png and icon.ico written')
    app.exit(0)
  } catch (e) { console.error(e); app.exit(1) }
})
