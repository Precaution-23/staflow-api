const fs = require("fs");
const path = require("path");
const fontkit = require("@pdf-lib/fontkit");
const sharp = require("sharp");
const storage = require("../utils/storage");

// A company's icon as phones want it: a square PNG with no see-through
// parts. Its own icon on white, or its initials on its brand colour when it
// hasn't uploaded one (as CompanyMark.vue in the web app).

const SIZES = [180, 192, 512];

let font = null;
const bold = () =>
  (font ??= fontkit.create(fs.readFileSync(path.join(path.dirname(require.resolve("dejavu-fonts-ttf/package.json")), "ttf/DejaVuSans-Bold.ttf"))));

const initialsOf = (name) => {
  const words = `${name}`.replace(/[^\p{L}\p{N}\s]/gu, "").split(/\s+/).filter(Boolean);
  return (([...(words[0] ?? "")][0] ?? "") + ([...(words[1] ?? "")][0] ?? "")).toUpperCase() || "S";
};

// The letters as shapes, so the server needs no fonts installed
function lettersSvg(text, size, color, share) {
  const run = bold().layout(text);
  const scale = (size * share) / bold().unitsPerEm;
  const capHeight = bold().layout("H").glyphs[0].path.bbox.maxY * scale;
  let x = (size - run.advanceWidth * scale) / 2;
  const y = (size + capHeight) / 2;
  const shapes = run.glyphs.map((g, i) => {
    const shape = `<path transform="translate(${x} ${y}) scale(${scale} ${-scale})" d="${g.path.toSVG()}"/>`;
    x += run.positions[i].xAdvance * scale;
    return shape;
  });
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" fill="${color}"/><g fill="#fff">${shapes.join("")}</g></svg>`,
  );
}

// The last icons made, so a phone asking again doesn't have it drawn again
const made = new Map();
const KEEP = 200;

/**
 * company: { id, name, brand_color }; file: its icon's File row, if any.
 * maskable: phones crop these to their own shape, so the middle holds
 * everything that matters.
 */
async function appIcon(company, file, size, maskable = false) {
  const key = [company.id, file?.id ?? `${company.name}|${company.brand_color}`, size, maskable].join(":");
  if (made.has(key)) return made.get(key);
  let png = null;
  if (file) {
    const inner = Math.round(size * (maskable ? 0.66 : 0.84));
    png = await storage
      .read(file.bucket, file.path)
      .then((b) => sharp(b).resize(inner, inner, { fit: "contain", background: "#ffffff" }).flatten({ background: "#ffffff" }).png().toBuffer())
      .then((input) => sharp({ create: { width: size, height: size, channels: 3, background: "#ffffff" } }).composite([{ input }]).png().toBuffer())
      // The file is missing or can't be drawn: the initials do
      .catch(() => null);
  }
  png ??= await sharp(lettersSvg(initialsOf(company.name), size, company.brand_color, maskable ? 0.36 : 0.44)).flatten().png().toBuffer();
  if (made.size >= KEEP) made.delete(made.keys().next().value);
  made.set(key, png);
  return png;
}

module.exports = { appIcon, SIZES };
