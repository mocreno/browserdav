/**
 * Draws the app's mark and writes it into `public/`: `icon.svg` (also the
 * favicon), PNG 192 and 512, a maskable 512, `apple-touch-icon.png` (180) and
 * `favicon.ico` (32). No dependencies: the mark is a few flat shapes, so this
 * script both writes them as SVG and rasterises them itself.
 *
 *     node scripts/icons.ts
 *
 * Colours: scripts/app-colors.ts; the shapes: `mark` below. After changing
 * either, run the script again and commit `public/`.
 */
import {writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {crc32, deflateSync} from 'node:zlib'

import {appColors} from './app-colors.ts'

/** A rectangle with rounded corners (`r` 0 — square ones). */
type Shape = {x: number; y: number; w: number; h: number; r: number}

type Layer = Shape & {fill: string}

/**
 * A folder on a 512 grid: the header's logo. `rounded` —
 * a tile with transparent corners (browsers, the favicon); without it the
 * tile fills the square, as maskable icons and the iPhone's home screen
 * want (they cut their own corners). The mark stays within the maskable
 * safe zone, a circle of 80% of the icon, as it is.
 */
function mark(rounded: boolean): Layer[] {
  const tile = appColors.iconField
  const folder = appColors.iconMark
  return [
    {
      x: 0,
      y: 0,
      w: 512,
      h: 512,
      r: rounded ? 112 : 0,
      fill: tile,
    },
    // The folder: its tab, then its body.
    {x: 112, y: 140, w: 128, h: 72, r: 20, fill: folder},
    {x: 112, y: 172, w: 288, h: 200, r: 28, fill: folder},
  ]
}

function svgOf(layers: Layer[]): string {
  const element = (layer: Layer) =>
    `<rect x="${layer.x}" y="${layer.y}" width="${layer.w}" height="${layer.h}" rx="${layer.r}" fill="${layer.fill}"/>`
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">',
    ...layers.map(layer => `  ${element(layer)}`),
    '</svg>',
    '',
  ].join('\n')
}

function contains(shape: Shape, x: number, y: number): boolean {
  if (x < shape.x || x >= shape.x + shape.w) return false
  if (y < shape.y || y >= shape.y + shape.h) return false
  // Outside a corner's circle, within its square: cut off.
  const cornerX = Math.min(
    Math.max(x, shape.x + shape.r),
    shape.x + shape.w - shape.r,
  )
  const cornerY = Math.min(
    Math.max(y, shape.y + shape.r),
    shape.y + shape.h - shape.r,
  )
  return (x - cornerX) ** 2 + (y - cornerY) ** 2 <= shape.r ** 2
}

function rgbOf(hex: string): number[] {
  if (!/^#[\da-f]{6}$/i.test(hex))
    throw new Error(`scripts/app-colors.ts: the icons take #rrggbb, not ${hex}`)
  return [1, 3, 5].map(at => Number.parseInt(hex.slice(at, at + 2), 16))
}

/**
 * RGBA pixels of the layers at `size` px, 4×4 samples per pixel. Where no
 * layer lies the pixel is transparent.
 */
function raster(layers: Layer[], size: number): Uint8Array {
  const samples = 4
  const step = 512 / size / samples
  const pixels = new Uint8Array(size * size * 4)
  const colours = layers.map(layer => rgbOf(layer.fill))
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      const sum = [0, 0, 0]
      let covered = 0
      for (let sy = 0; sy < samples; sy++)
        for (let sx = 0; sx < samples; sx++) {
          const x = (px * samples + sx + 0.5) * step
          const y = (py * samples + sy + 0.5) * step
          // The topmost layer under the sample decides its colour.
          const top = layers.findLastIndex(layer => contains(layer, x, y))
          if (top === -1) continue
          covered++
          for (let c = 0; c < 3; c++) sum[c] = sum[c]! + colours[top]![c]!
        }
      const at = (py * size + px) * 4
      for (let c = 0; c < 3; c++)
        pixels[at + c] = covered ? Math.round(sum[c]! / covered) : 0
      pixels[at + 3] = Math.round((covered / samples ** 2) * 255)
    }
  return pixels
}

function pngOf(pixels: Uint8Array, size: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const typed = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(typed))
    return Buffer.concat([length, typed, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bits per channel
  header[9] = 6 // RGBA
  // Each row starts with filter 0 (none).
  const rows = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++)
    Buffer.from(pixels.buffer, y * size * 4, size * 4).copy(
      rows,
      y * (size * 4 + 1) + 1,
    )
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, {level: 9})),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** An ICO with one PNG inside, as every browser reads it. */
function icoOf(png: Buffer, size: number): Buffer {
  const header = Buffer.alloc(22)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2) // icon
  header.writeUInt16LE(1, 4) // one image
  header[6] = size
  header[7] = size
  header.writeUInt16LE(1, 10) // colour planes
  header.writeUInt16LE(32, 12) // bits per pixel
  header.writeUInt32LE(png.length, 14)
  header.writeUInt32LE(22, 18) // where the image starts
  return Buffer.concat([header, png])
}

const publicDir = fileURLToPath(new URL('../public/', import.meta.url))
const write = (name: string, data: string | Buffer) => {
  writeFileSync(publicDir + name, data)
  console.log(`public/${name}`)
}
const png = (layers: Layer[], size: number) => pngOf(raster(layers, size), size)

const tile = mark(true)
const square = mark(false)
write('icon.svg', svgOf(tile))
write('icon-192.png', png(tile, 192))
write('icon-512.png', png(tile, 512))
write('icon-maskable-512.png', png(square, 512))
write('apple-touch-icon.png', png(square, 180))
write('favicon.ico', icoOf(png(tile, 32), 32))
