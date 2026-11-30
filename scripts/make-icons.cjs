#!/usr/bin/env node
/**
 * 由 resources/icon.svg 生成各平台图标。
 *
 * 前置：装了 Inkscape（用命令行调用，矢量渲染每个尺寸，比位图缩放清晰）。
 * 用法：node scripts/make-icons.cjs
 *
 * 产物：
 *   resources/icon.png      512×512，开发时的窗口与 dock 图标
 *   resources/icon.icns     macOS 应用包
 *   resources/icon.ico      Windows 应用包
 *
 * .icns 依赖 macOS 自带的 iconutil，非 macOS 上跳过，其余照做。
 */
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'resources/icon.svg')
const OUT = path.join(ROOT, 'resources')
const INKSCAPE = '/Applications/Inkscape.app/Contents/MacOS/inkscape'

const SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024]

/** ICO 里 256 要用 0 表示：目录项宽高各占一字节 */
const toIco = (pngDir) => {
  const entries = SIZES.filter((s) => s <= 256).map((size) => ({
    size,
    data: fs.readFileSync(path.join(pngDir, `icon-${size}.png`))
  }))

  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)

  let offset = header.length + entries.length * 16
  const dir = entries.map((entry) => {
    const buf = Buffer.alloc(16)
    buf.writeUInt8(entry.size === 256 ? 0 : entry.size, 0)
    buf.writeUInt8(entry.size === 256 ? 0 : entry.size, 1)
    buf.writeUInt8(0, 2)
    buf.writeUInt8(0, 3)
    buf.writeUInt16LE(1, 4)
    buf.writeUInt16LE(32, 6)
    buf.writeUInt32LE(entry.data.length, 8)
    buf.writeUInt32LE(offset, 12)
    offset += entry.data.length
    return buf
  })

  return Buffer.concat([header, ...dir, ...entries.map((e) => e.data)])
}

const main = () => {
  if (!fs.existsSync(SRC)) throw new Error(`找不到 ${SRC}`)
  if (!fs.existsSync(INKSCAPE)) throw new Error(`找不到 Inkscape：${INKSCAPE}`)

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobpilot-icons-'))
  for (const size of SIZES) {
    execFileSync(INKSCAPE, [
      '--export-type=png',
      `--export-filename=${path.join(tmp, `icon-${size}.png`)}`,
      '-w',
      String(size),
      '-h',
      String(size),
      SRC
    ])
  }

  // 开发时的窗口 / dock 图标用 512：dock 会把小图放大，256 在 Retina 上偏糊
  fs.copyFileSync(path.join(tmp, 'icon-512.png'), path.join(OUT, 'icon.png'))
  fs.writeFileSync(path.join(OUT, 'icon.ico'), toIco(tmp))
  console.log('✓ resources/icon.png')
  console.log('✓ resources/icon.ico')

  if (process.platform === 'darwin') {
    const iconset = path.join(tmp, 'icon.iconset')
    fs.mkdirSync(iconset)
    const pairs = [
      [16, 'icon_16x16.png'],
      [32, 'icon_16x16@2x.png'],
      [32, 'icon_32x32.png'],
      [64, 'icon_32x32@2x.png'],
      [128, 'icon_128x128.png'],
      [256, 'icon_128x128@2x.png'],
      [256, 'icon_256x256.png'],
      [512, 'icon_256x256@2x.png'],
      [512, 'icon_512x512.png'],
      [1024, 'icon_512x512@2x.png']
    ]
    for (const [size, name] of pairs) {
      fs.copyFileSync(path.join(tmp, `icon-${size}.png`), path.join(iconset, name))
    }
    execFileSync('iconutil', ['-c', 'icns', iconset, '-o', path.join(OUT, 'icon.icns')])
    console.log('✓ resources/icon.icns')
  } else {
    console.log('· 非 macOS，跳过 icon.icns')
  }

  fs.rmSync(tmp, { recursive: true, force: true })
}

main()
