const fs = require("fs");
const crypto = require("crypto");
const moment = require("moment");
const { PDFDocument, PDFTextField, PDFCheckBox, PDFSignature, degrees, rgb } = require("pdf-lib");
const fontkit = require("@pdf-lib/fontkit");

// PDF work for document signing, ported from yep-api: reading page sizes and
// built-in form boxes when a PDF is uploaded, and writing the entered values
// into the finished PDF with a signing record page at the end.
//
// Field positions are stored as fractions (0–1) of the page as it's shown on
// screen, measured from the top left. PDF coordinates start at the bottom
// left and pages can be rotated, so `toPdf` converts between the two.

const MAX_PAGES = 50;

// DejaVu Sans covers Ghanaian letters such as Ɔ and Ɛ, which the PDF
// standard fonts can't draw
let fontBytes = null;
const font = () => {
  if (!fontBytes) {
    fontBytes = {
      regular: fs.readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf")),
      bold: fs.readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf")),
    };
  }
  return fontBytes;
};

const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

const load = (buffer) => PDFDocument.load(buffer, { updateMetadata: false });

// The visible area of a page and its rotation (0, 90, 180 or 270)
function pageBox(page) {
  const box = page.getCropBox();
  const rotation = (((page.getRotation().angle || 0) % 360) + 360) % 360;
  return { ...box, rotation };
}

// The page's size as shown on screen, in points
function shownSize(page) {
  const { width, height, rotation } = pageBox(page);
  return rotation % 180 === 0 ? { width, height } : { width: height, height: width };
}

// A point on the page as shown (fractions from the top left) → PDF points
function toPdf(page, fx, fy) {
  const { x, y, width: w, height: h, rotation } = pageBox(page);
  const shown = shownSize(page);
  const dx = fx * shown.width;
  const dy = fy * shown.height;
  switch (rotation) {
    case 90:
      return { x: x + dy, y: y + dx };
    case 180:
      return { x: x + w - dx, y: y + dy };
    case 270:
      return { x: x + w - dy, y: y + h - dx };
    default:
      return { x: x + dx, y: y + h - dy };
  }
}

// ---------------------------------------------------------------------------
// Reading an uploaded PDF
// ---------------------------------------------------------------------------

// Opens an uploaded PDF. Returns { pages: [{ width, height }], fields } where
// fields are the PDF's own fillable boxes, as suggestions. Throws a readable
// error for encrypted or broken files.
async function inspectPdf(buffer) {
  let pdf;
  try {
    pdf = await load(buffer);
  } catch (error) {
    if (/encrypt/i.test(error.message)) {
      throw new Error("This PDF is password-protected. Remove the password and upload it again");
    }
    throw new Error("This PDF couldn't be read. Try saving it again as a PDF and re-uploading");
  }

  // pdf-lib reads lazily, so a damaged file can also fail here
  let pdfPages;
  try {
    pdfPages = pdf.getPages();
  } catch {
    throw new Error("This PDF couldn't be read. Try saving it again as a PDF and re-uploading");
  }
  if (!pdfPages.length) throw new Error("This PDF has no pages");
  if (pdfPages.length > MAX_PAGES) throw new Error(`Upload a PDF with up to ${MAX_PAGES} pages`);

  const pages = pdfPages.map((p) => {
    const { width, height } = shownSize(p);
    return { width: Math.round(width * 100) / 100, height: Math.round(height * 100) / 100 };
  });

  return { pages, fields: formFields(pdf, pdfPages) };
}

// The PDF's built-in form boxes as field suggestions (only on unrotated
// pages, where the position maps straight across)
function formFields(pdf, pdfPages) {
  let form;
  try {
    form = pdf.getForm();
  } catch (error) {
    return [];
  }

  const found = [];
  for (const f of form.getFields()) {
    let type = null;
    if (f instanceof PDFSignature) type = "signature";
    else if (f instanceof PDFCheckBox) type = "checkbox";
    else if (f instanceof PDFTextField) type = guessTextType(f.getName());
    if (!type) continue;

    for (const widget of f.acroField.getWidgets()) {
      const pageIndex = widgetPage(pdf, pdfPages, widget);
      if (pageIndex < 0) continue;
      const page = pdfPages[pageIndex];
      const { x, y, width, height, rotation } = pageBox(page);
      if (rotation) continue;
      const r = widget.getRectangle();
      const field = {
        type,
        label: readableName(f.getName()),
        page: pageIndex + 1,
        x: (r.x - x) / width,
        y: (y + height - (r.y + r.height)) / height,
        width: r.width / width,
        height: r.height / height,
      };
      if (field.width > 0 && field.height > 0) found.push(clampBox(field));
    }
  }
  return found.slice(0, 100);
}

// Which page a form box is on: its /P entry, or failing that the page whose
// annotations list it
function widgetPage(pdf, pdfPages, widget) {
  const p = widget.P();
  if (p) {
    const i = pdfPages.findIndex((page) => page.ref === p);
    if (i >= 0) return i;
  }
  const ref = pdf.context.getObjectRef(widget.dict);
  if (!ref) return -1;
  return pdfPages.findIndex((page) => {
    const annots = page.node.Annots();
    return !!annots && annots.asArray().some((a) => a === ref);
  });
}

const guessTextType = (name) => {
  const n = `${name}`.toLowerCase();
  if (/sign/.test(n)) return "signature";
  if (/initial/.test(n)) return "initials";
  if (/date|dob/.test(n)) return "date";
  if (/(full|your|employee|staff)?[\s_.-]*name/.test(n) && !/company|bank|account/.test(n)) {
    return "full_name";
  }
  return "text";
};

// "employee.bank_branch" → "Bank branch"
const readableName = (name) => {
  const text = `${name ?? ""}`
    .split(".")
    .pop()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .substring(0, 200);
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : null;
};

function clampBox(f) {
  const c = (v) => Math.min(1, Math.max(0, v));
  const x = c(f.x);
  const y = c(f.y);
  return { ...f, x, y, width: Math.min(c(f.width), 1 - x), height: Math.min(c(f.height), 1 - y) };
}

// ---------------------------------------------------------------------------
// The finished PDF
// ---------------------------------------------------------------------------

const formatDate = (value) => {
  const m = moment(value, "YYYY-MM-DD", true);
  return m.isValid() ? m.format("D MMM YYYY") : `${value}`;
};

// A moment in the company's time zone, e.g. "9 Dec 2026, 14:05 (Africa/Accra)"
function formatTime(value, timeZone) {
  if (!value) return "—";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(value))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute} (${timeZone})`;
}

// The largest font size (up to `max`) at which the text fits the box
function fitSize(text, f, boxWidth, boxHeight, max = 12) {
  let size = Math.min(max, boxHeight * 0.7);
  while (size > 5 && f.widthOfTextAtSize(text, size) > boxWidth - 4) size -= 0.5;
  return Math.max(size, 5);
}

// Writes one value into its box
async function drawField(pdf, page, field, fonts) {
  const value = field.value;
  if (value === null || value === undefined || value === "") return;

  const { rotation } = pageBox(page);
  const shown = shownSize(page);
  const boxW = field.width * shown.width;
  const boxH = field.height * shown.height;
  // Content is drawn from the box's bottom left as shown, turned to match
  // the page so it reads upright
  const at = (fx, fy) => toPdf(page, fx, fy);
  const rotate = degrees(rotation);

  if (field.type === "signature" || field.type === "initials") {
    const png = Buffer.from(`${value}`.replace(/^data:image\/png;base64,/, ""), "base64");
    const image = await pdf.embedPng(png);
    const scale = Math.min(boxW / image.width, boxH / image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    // Centred in the box
    const offsetX = (boxW - w) / 2 / shown.width;
    const offsetY = (boxH - h) / 2 / shown.height;
    const origin = at(field.x + offsetX, field.y + field.height - offsetY);
    page.drawImage(image, { ...origin, width: w, height: h, rotate });
    return;
  }

  let text;
  if (field.type === "checkbox") {
    if (value !== "true") return;
    text = "✓";
  } else if (field.type === "date") {
    text = formatDate(value);
  } else {
    text = `${value}`.replace(/\s+/g, " ").trim();
  }

  const size = field.type === "checkbox" ? Math.min(boxW, boxH) * 0.8 : fitSize(text, fonts.regular, boxW, boxH);
  // Vertically centred: the baseline sits a little below the middle
  const baseline = (boxH - size) / 2 + size * 0.22;
  const origin = at(field.x + 2 / shown.width, field.y + field.height - baseline / shown.height);
  page.drawText(text, { ...origin, size, font: fonts.regular, color: rgb(0.05, 0.05, 0.2), rotate });
}

// Adds the signing record page(s): who filled the file in, when, and from
// where. Times are in the company's time zone.
function drawSummary(pdf, request, signers, fonts, timeZone) {
  const when = (v) => formatTime(v, timeZone);
  const W = 595.28;
  const H = 841.89;
  const margin = 50;
  let page = pdf.addPage([W, H]);
  let y = H - margin;
  const grey = rgb(0.4, 0.4, 0.45);
  const dark = rgb(0.1, 0.1, 0.15);

  const line = (text, { size = 10, bold = false, color = dark, gap = 4 } = {}) => {
    const f = bold ? fonts.bold : fonts.regular;
    // Wrap long lines
    const words = `${text}`.split(" ");
    let current = "";
    const lines = [];
    for (const w of words) {
      const next = current ? `${current} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) > W - margin * 2 && current) {
        lines.push(current);
        current = w;
      } else current = next;
    }
    lines.push(current);
    for (const l of lines) {
      if (y < margin + size) {
        page = pdf.addPage([W, H]);
        y = H - margin;
      }
      page.drawText(l, { x: margin, y: y - size, size, font: f, color });
      y -= size + gap;
    }
  };

  line("Signing record", { size: 18, bold: true, gap: 10 });
  line(request.title, { size: 12, bold: true, gap: 2 });
  line(`Reference: SR-${request.id}`, { color: grey });
  line(`Sent: ${when(request.sent_at)}`, { color: grey });
  line(`Completed: ${when(request.completed_at)}`, { color: grey });
  line(`Original file: ${request.file_name}`, { color: grey });
  line(`Original file SHA-256: ${request.file_sha256}`, { size: 8, color: grey, gap: 14 });

  for (const s of signers) {
    line(`${s.role_label}: ${s.name}`, { size: 11, bold: true, gap: 3 });
    if (s.email) line(`Email: ${s.email}`);
    if (s.outside) {
      line(`Identity: outside the company; confirmed with a one-time code sent to their email${s.verified_at ? `, ${when(s.verified_at)}` : ""}`);
    } else {
      line("Identity: signed in to their StaFlow account");
    }
    line(`Opened: ${when(s.viewed_at)}`);
    line(`Completed: ${when(s.completed_at)}`);
    if (s.methods?.length) line(`Signature: ${s.methods.join(", ")}`);
    if (s.ip) line(`IP address: ${s.ip}`);
    if (s.user_agent) line(`Device: ${`${s.user_agent}`.substring(0, 160)}`, { size: 8, color: grey });
    y -= 10;
  }

  line(
    `This document was filled in and signed electronically in StaFlow for ${request.company_name}. ${signers.some((s) => s.outside) ? "Each person in the company signed in to their own account; each person outside it opened a private link sent to their email and confirmed a one-time code sent there" : "Each person signed in to their own account"} to complete their part. The values were written onto the original file, which is kept unchanged.`,
    { size: 8, color: grey }
  );
}

// Builds the finished PDF. `fields` carry their values; `signers` the
// record's details; `request` also carries company_name. Returns
// { buffer, sha256 }.
async function buildCompletedPdf(originalBuffer, request, fields, signers, timeZone = "Africa/Accra") {
  const pdf = await load(originalBuffer);
  pdf.registerFontkit(fontkit);
  const bytes = font();
  const fonts = {
    regular: await pdf.embedFont(bytes.regular, { subset: true }),
    bold: await pdf.embedFont(bytes.bold, { subset: true }),
  };

  // The PDF's own form boxes would otherwise sit on top of our values
  try {
    const form = pdf.getForm();
    form.getFields().forEach((f) => form.removeField(f));
  } catch (error) {
    // No form, or one pdf-lib can't edit; our values are drawn on top anyway
  }

  const pages = pdf.getPages();
  for (const field of fields) {
    const page = pages[field.page - 1];
    if (page) await drawField(pdf, page, field, fonts);
  }

  drawSummary(pdf, request, signers, fonts, timeZone);

  const buffer = Buffer.from(await pdf.save());
  return { buffer, sha256: sha256(buffer) };
}

module.exports = {
  MAX_PAGES,
  sha256,
  inspectPdf,
  buildCompletedPdf,
  formatDate,
};
