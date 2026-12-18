const fs = require("fs");
const moment = require("moment");
const sharp = require("sharp");
const { PDFDocument, rgb } = require("pdf-lib");
const fontkit = require("@pdf-lib/fontkit");
const { models } = require("../../database/models");
const storage = require("../utils/storage");
const reports = require("./reports");

// A report as a PDF, in the company's colour with its logo: the headline
// numbers and charts on the first page, then the table, landscape A4.
// Charts are drawn here (no browser), with their values written on, as a
// printed chart has no hover.

const W = 842;
const H = 595;
const M = 36;
const INK = rgb(0.16, 0.16, 0.2);
const MUTED = rgb(0.42, 0.42, 0.47);
const LINE = rgb(0.88, 0.88, 0.91);
const SOFT = rgb(0.965, 0.965, 0.975);
const WHITE = rgb(1, 1, 1);
// Categorical slots 1–3 (blue, orange, aqua), as on screen
const SERIES = ["#257de0", "#f47230", "#00b894"].map(hex);

function hex(h) {
  const n = parseInt(h.replace("#", ""), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}
const brandOf = (company) => (/^#?[0-9a-f]{6}$/i.test(company.brand_color ?? "") ? hex(company.brand_color) : hex("#5b4bd6"));

let fonts = null;
const fontBytes = () =>
  (fonts ??= {
    regular: fs.readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf")),
    bold: fs.readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf")),
  });

// The logo as a PNG pdf-lib can embed, or null
async function logoPng(company) {
  if (!company.logo_file_id) return null;
  try {
    const file = await models.File.findByPk(company.logo_file_id);
    if (!file || file.status !== "ready") return null;
    return await sharp(await storage.read(file.bucket, file.path)).resize({ height: 120, withoutEnlargement: true }).png().toBuffer();
  } catch {
    return null;
  }
}

// 👉 Numbers, as on screen
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const money = new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function fmt(v, format, short = false) {
  if (v === null || v === undefined) return "—";
  if (format === "percent") return `${Math.round(v)}%`;
  if (format === "decimal") return short ? `${Number(v.toFixed(1))}` : v.toFixed(2);
  if (format === "money") return short || v >= 1e6 ? compact.format(v) : money.format(v);
  return Number.isInteger(v) ? v.toLocaleString("en") : v.toFixed(1);
}
function cellText(v, type) {
  if (v === null || v === undefined || v === "") return "—";
  if (type === "date") return moment(v, "YYYY-MM-DD").format("D MMM YYYY");
  if (type === "money") return money.format(Number(v));
  if (type === "number") return typeof v === "number" ? v.toLocaleString("en") : `${v}`;
  return `${v}`;
}
const niceTop = (max, format) => {
  if (format === "percent" && max <= 100) return 100;
  const m = Math.max(format === "decimal" ? 0.5 : 4, max);
  const step = Math.pow(10, Math.floor(Math.log10(m / 4)));
  return ([1, 2, 2.5, 5, 10].map((x) => x * step).find((n) => n * 4 >= m) ?? m / 4) * 4;
};

/**
 * Draws the PDF. report: what reports.run returns; filters: { department }.
 */
async function draw(company, report, { department }) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const f = { regular: await doc.embedFont(fontBytes().regular, { subset: true }), bold: await doc.embedFont(fontBytes().bold, { subset: true }) };
  doc.setTitle(`${report.title} – ${company.name}`);
  doc.setAuthor("StaFlow");
  const brand = brandOf(company);
  const logoBytes = await logoPng(company);
  const logo = logoBytes ? await doc.embedPng(logoBytes) : null;

  const width = (s, size, font = f.regular) => font.widthOfTextAtSize(`${s}`, size);
  const fit = (s, size, max, font = f.regular) => {
    let t = `${s}`;
    if (width(t, size, font) <= max) return t;
    while (t.length > 1 && width(`${t}…`, size, font) > max) t = t.slice(0, -1);
    return `${t}…`;
  };
  let page;
  const text = (s, x, y, { size = 9, font = f.regular, color = INK, maxWidth } = {}) =>
    page.drawText(maxWidth ? fit(s, size, maxWidth, font) : `${s}`, { x, y, size, font, color });
  const right = (s, x, y, opts = {}) => text(s, x - width(s, opts.size ?? 9, opts.font ?? f.regular), y, opts);
  const center = (s, x, y, opts = {}) => text(s, x - width(s, opts.size ?? 9, opts.font ?? f.regular) / 2, y, opts);

  const period =
    report.key === "people"
      ? `As of ${moment(report.to).format("D MMM YYYY")}`
      : report.key === "headcount"
        ? `On ${moment(report.to).format("D MMM YYYY")}`
        : report.key === "performance"
          ? `${moment(report.to).year()}`
          : `${moment(report.from).format("D MMM YYYY")} – ${moment(report.to).format("D MMM YYYY")}`;
  const subtitle = `${period} · ${department ?? "All departments"}`;

  // A page with the header band; returns the y under it
  const newPage = (continued = false) => {
    page = doc.addPage([W, H]);
    page.drawRectangle({ x: 0, y: H - 6, width: W, height: 6, color: brand });
    let x = M;
    if (logo) {
      const h = 26;
      const w = Math.min(120, (logo.width / logo.height) * h);
      page.drawImage(logo, { x, y: H - 22 - h, width: w, height: (w / logo.width) * logo.height });
      x += w + 10;
    }
    text(company.name, x, H - 36, { size: 11, font: f.bold, color: brand });
    if (continued) {
      right(`${report.title} (continued)`, W - M, H - 30, { size: 11, font: f.bold });
      right(subtitle, W - M, H - 44, { size: 8.5, color: MUTED });
    } else right(subtitle, W - M, H - 36, { size: 9, color: MUTED });
    page.drawLine({ start: { x: M, y: H - 58 }, end: { x: W - M, y: H - 58 }, thickness: 0.6, color: LINE });
    return H - 74;
  };

  // 👉 Page 1: title, numbers, charts
  let y = newPage();
  text(report.title, M, y - 14, { size: 20, font: f.bold });
  text(report.description, M, y - 30, { size: 9, color: MUTED, maxWidth: W - 2 * M });
  y -= 50;
  const stats = report.summary.slice(0, 5);
  if (stats.length) {
    const gap = 10;
    const bw = (W - 2 * M - gap * (stats.length - 1)) / stats.length;
    stats.forEach((s, i) => {
      const x = M + i * (bw + gap);
      page.drawRectangle({ x, y: y - 46, width: bw, height: 46, color: SOFT });
      text(fit(s.value, 16, bw - 20, f.bold), x + 10, y - 22, { size: 16, font: f.bold });
      text(s.label, x + 10, y - 37, { size: 7.5, color: MUTED, maxWidth: bw - 20 });
    });
    y -= 62;
  }

  // Charts, two to a row; a third row goes on a new page
  const gap = 18;
  const cw = (W - 2 * M - gap) / 2;
  const ch = 162;
  const charts = report.charts;
  for (let i = 0; i < charts.length; i++) {
    const col = i % 2;
    if (col === 0 && i > 0) y -= ch + 14;
    if (col === 0 && y - ch < M + 20) y = newPage(true) - 10;
    drawChart(charts[i], M + col * (cw + gap), y, cw, ch);
  }

  function drawChart(c, x0, top, w, h) {
    page.drawRectangle({ x: x0, y: top - h, width: w, height: h, borderColor: LINE, borderWidth: 0.6 });
    text(c.title, x0 + 12, top - 18, { size: 10, font: f.bold, maxWidth: w - 24 });
    let plotTop = top - 30;
    if (c.series.length > 1) {
      let lx = x0 + 12;
      c.series.forEach((s, si) => {
        page.drawRectangle({ x: lx, y: plotTop - 7, width: 7, height: 7, color: SERIES[si] });
        text(s.name, lx + 10, plotTop - 7, { size: 7.5, color: MUTED });
        lx += width(s.name, 7.5) + 26;
      });
      plotTop -= 14;
    }
    const all = c.series.flatMap((s) => s.data);
    const max = Math.max(0, ...all);

    if (c.kind === "hbar") {
      const rows = c.labels.length;
      const avail = plotTop - (top - h) - 10;
      const rowH = Math.min(18, avail / rows);
      const size = rowH < 12 ? 6.5 : 7.5;
      const labelW = Math.min(130, w * 0.32);
      const ends = c.series[0].data.map((v) => fmt(v, c.format, c.format === "money"));
      const valueW = Math.max(...ends.map((e) => width(e, size, f.bold))) + 8;
      const barMax = w - 24 - labelW - 6 - valueW;
      c.labels.forEach((l, li) => {
        const yy = plotTop - (li + 1) * rowH;
        const v = c.series[0].data[li];
        right(fit(l, size, labelW), x0 + 12 + labelW, yy + rowH * 0.3, { size, color: MUTED });
        const bw = max ? Math.max(1.5, (v / max) * barMax) : 1.5;
        page.drawRectangle({ x: x0 + 12 + labelW + 6, y: yy + rowH * 0.18, width: bw, height: rowH * 0.64, color: SERIES[0] });
        text(ends[li], x0 + 12 + labelW + 6 + bw + 4, yy + rowH * 0.3, { size, font: f.bold });
      });
      return;
    }

    // Line and vertical bars: an axis, 4 gridlines, labels under
    const topV = niceTop(max, c.format);
    const left = x0 + 40;
    const plotW = w - 52;
    const base = top - h + 24;
    const plotH = plotTop - base - 4;
    const yAt = (v) => base + (v / topV) * plotH;
    for (let t = 0; t <= 4; t++) {
      const v = (topV / 4) * t;
      page.drawLine({ start: { x: left, y: yAt(v) }, end: { x: left + plotW, y: yAt(v) }, thickness: t ? 0.4 : 0.8, color: t ? LINE : rgb(0.76, 0.76, 0.79) });
      right(fmt(v, c.format, true), left - 5, yAt(v) - 2.5, { size: 7, color: MUTED });
    }
    const n = c.labels.length;
    const band = plotW / Math.max(1, n);
    const cx = (i) => left + band * i + band / 2;
    const every = Math.max(1, Math.ceil(n / Math.floor(plotW / 46)));
    c.labels.forEach((l, i) => {
      if (i % every === 0) center(fit(l, 7, band * every - 4), cx(i), base - 11, { size: 7, color: MUTED });
    });
    if (c.kind === "line") {
      c.series.forEach((s, si) => {
        for (let i = 1; i < n; i++) page.drawLine({ start: { x: cx(i - 1), y: yAt(s.data[i - 1]) }, end: { x: cx(i), y: yAt(s.data[i]) }, thickness: 1.6, color: SERIES[si] });
        s.data.forEach((v, i) => page.drawCircle({ x: cx(i), y: yAt(v), size: 2.4, color: SERIES[si], borderColor: WHITE, borderWidth: 1 }));
        // The last value, written on
        const last = s.data.at(-1);
        right(fmt(last, c.format), cx(n - 1), yAt(last) + 6, { size: 7.5, font: f.bold });
      });
      return;
    }
    const k = c.series.length;
    const bw = Math.max(2, Math.min(26, (band * 0.66 - 1.5 * (k - 1)) / k));
    c.series.forEach((s, si) =>
      s.data.forEach((v, i) => {
        if (!v) return;
        const bx = cx(i) - (bw * k + 1.5 * (k - 1)) / 2 + si * (bw + 1.5);
        page.drawRectangle({ x: bx, y: base, width: bw, height: yAt(v) - base, color: SERIES[si] });
        // Values on the bars when there's room to read them
        if (n * k <= 16) center(fmt(v, c.format, true), bx + bw / 2, yAt(v) + 3, { size: 6.5, font: f.bold });
      }),
    );
  }

  // 👉 The table
  const cols = report.columns;
  const rows = report.rows;
  if (rows.length) {
    const size = cols.length > 10 ? 7 : 8;
    const numeric = (c) => c.type === "number" || c.type === "money";
    // Widths from the longest text in each column, shared out to fit
    const natural = cols.map((c) => Math.min(170, Math.max(width(c.label, size, f.bold), ...rows.slice(0, 300).map((r) => width(cellText(r[c.key], c.type), size))) + 12));
    const scale = Math.min(1.6, (W - 2 * M) / natural.reduce((a, b) => a + b, 0));
    const widths = natural.map((n) => n * scale);
    const rowH = size + 8;
    const header = (yy) => {
      page.drawRectangle({ x: M, y: yy - rowH, width: W - 2 * M, height: rowH, color: SOFT });
      let x = M;
      cols.forEach((c, i) => {
        const label = fit(c.label.toUpperCase(), size - 0.5, widths[i] - 10, f.bold);
        if (numeric(c)) right(label, x + widths[i] - 5, yy - rowH + 5, { size: size - 0.5, font: f.bold, color: MUTED });
        else text(label, x + 5, yy - rowH + 5, { size: size - 0.5, font: f.bold, color: MUTED });
        x += widths[i];
      });
      return yy - rowH;
    };
    y = newPage(true);
    text(`${rows.length} ${rows.length === 1 ? "row" : "rows"}`, M, y - 4, { size: 11, font: f.bold });
    y = header(y - 14);
    for (const r of rows) {
      if (y - rowH < M + 18) y = header(newPage(true) - 4);
      let x = M;
      cols.forEach((c, i) => {
        const t = fit(cellText(r[c.key], c.type), size, widths[i] - 10);
        if (numeric(c)) right(t, x + widths[i] - 5, y - rowH + 5, { size });
        else text(t, x + 5, y - rowH + 5, { size });
        x += widths[i];
      });
      y -= rowH;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: LINE });
    }
  }

  // 👉 Footers
  const pages = doc.getPages();
  const made = `Made with StaFlow for ${company.name} on ${moment().format("D MMM YYYY")}`;
  pages.forEach((p, i) => {
    page = p;
    text(made, M, 18, { size: 7, color: MUTED });
    right(`Page ${i + 1} of ${pages.length}`, W - M, 18, { size: 7, color: MUTED });
  });
  return Buffer.from(await doc.save());
}

/**
 * Runs a report and returns it as a PDF download: { filename, content }
 * (base64). Same permissions and filters as the report.
 */
async function reportPdf(ctx, args) {
  const report = await reports.run(ctx, args);
  const dept = args.department_id ? await models.Department.findByPk(args.department_id) : null;
  const content = await draw(ctx.company, report, { department: dept?.name ?? null });
  const filename = `${report.title} ${report.to}${dept ? ` - ${dept.name}` : ""}.pdf`.replace(/[\\/:*?"<>|]+/g, "");
  return { filename, content: content.toString("base64") };
}

module.exports = { reportPdf, draw };
