// One-off: rasterize the brand mark (public/logo-emblem.svg) into the PNG app
// icons + favicon.ico. The mark ships as indigo-on-transparent, which would
// disappear once flattened onto an indigo tile — so this recolors it to white in
// memory first and renders it on the brand indigo, inset so the chevrons don't
// touch the tile edge.
//
// Needs `sharp`, which is not a portal dependency. Run it with sharp resolvable,
// e.g.:  bun add -d sharp && node scripts/gen-branding.mjs
import sharp from 'sharp'
import { readFileSync, writeFileSync } from 'node:fs'

const INDIGO = { r: 0x13, g: 0x1e, b: 0x87, alpha: 1 }
const mark = readFileSync(new URL('../public/logo-emblem.svg', import.meta.url), 'utf8')
  .replace(/fill="#131e87"/gi, 'fill="#ffffff"')
// Pad the 40x40 viewBox out to 52x52 so the mark sits inside a margin.
const svg = Buffer.from(
  mark.replace('viewBox="0 0 40 40"', 'viewBox="-6 -6 52 52"').replace(/width="40" height="40"/, 'width="52" height="52"')
)

const render = (size, bg) => {
  let img = sharp(svg, { density: 512 }).resize(size, size, { fit: 'contain' })
  if (bg) img = img.flatten({ background: bg })
  return img.png().toBuffer()
}

// PNG app icons — flattened on indigo so home-screen / PWA tiles have no transparent corners.
writeFileSync(new URL('../public/icon-512.png', import.meta.url), await render(512, INDIGO))
writeFileSync(new URL('../public/apple-touch-icon.png', import.meta.url), await render(180, INDIGO))

// favicon.ico — pack 16/32/48 PNGs into an ICO container (PNG-in-ICO; all modern
// browsers support it). Indigo-backed so the white mark reads on any tab colour.
const sizes = [16, 32, 48]
const pngs = await Promise.all(sizes.map((s) => render(s, INDIGO)))
const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let offset = 6 + sizes.length * 16
const dir = Buffer.concat(
  sizes.map((s, i) => {
    const e = Buffer.alloc(16)
    e.writeUInt8(s >= 256 ? 0 : s, 0)
    e.writeUInt8(s >= 256 ? 0 : s, 1)
    e.writeUInt8(0, 2)
    e.writeUInt8(0, 3)
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(pngs[i].length, 8)
    e.writeUInt32LE(offset, 12)
    offset += pngs[i].length
    return e
  })
)
writeFileSync(new URL('../public/favicon.ico', import.meta.url), Buffer.concat([header, dir, ...pngs]))
console.log('Branding generated: icon-512.png, apple-touch-icon.png, favicon.ico')
