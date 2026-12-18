const crypto = require("crypto");
const sharp = require("sharp");
const { models } = require("../../database/models");
const storage = require("../utils/storage");
const RequestError = require("../utils/RequestError");

const { File } = models;

// Uploads, two ways:
// - images (logo, icon, sign-in photo, avatars) come through the API as
//   base64, because the API cleans and resizes them: storeImage()
// - documents go straight from the browser to storage with a signed link,
//   then the API checks what arrived: requestUpload() then completeUpload()
// Every file gets a row in `files`, so each company's storage can be
// counted and cleaned up.

const OLE = [0xd0, 0xcf, 0x11, 0xe0];
const ZIP = [0x50, 0x4b, 0x03, 0x04];

// 👉 Types we accept, with the bytes each real file starts with, so a
// renamed executable can't pass as a PDF (as in yep-api's helpers/files.js)
const TYPES = {
  "image/png": { ext: "png", label: "PNG", is: (b) => starts(b, [0x89, 0x50, 0x4e, 0x47]) },
  "image/jpeg": { ext: "jpg", label: "JPG", is: (b) => starts(b, [0xff, 0xd8, 0xff]) },
  "image/webp": {
    ext: "webp",
    label: "WebP",
    is: (b) => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP",
  },
  "image/svg+xml": {
    ext: "svg",
    label: "SVG",
    is: (b) => /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(b.subarray(0, 2048).toString("utf-8").replace(/^﻿/, "")),
  },
  "application/pdf": { ext: "pdf", label: "PDF", is: (b) => b.subarray(0, 4).toString() === "%PDF" },
  "application/msword": { ext: "doc", label: "Word", is: (b) => starts(b, OLE) },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    ext: "docx",
    label: "Word",
    is: (b) => starts(b, ZIP),
  },
  // Older Office files share one container format, and the newer ones are
  // zip files, so the first bytes say which family, not which app
  "application/vnd.ms-excel": { ext: "xls", label: "Excel", is: (b) => starts(b, OLE) },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { ext: "xlsx", label: "Excel", is: (b) => starts(b, ZIP) },
  "application/vnd.ms-powerpoint": { ext: "ppt", label: "PowerPoint", is: (b) => starts(b, OLE) },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": {
    ext: "pptx",
    label: "PowerPoint",
    is: (b) => starts(b, ZIP),
  },
};
function starts(buffer, bytes) {
  return bytes.every((x, i) => buffer[i] === x);
}

const IMAGES = ["image/png", "image/jpeg", "image/webp"];
const DOCUMENTS = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];
// Documents (Phase 3) also take Excel and PowerPoint
const OFFICE = [
  ...DOCUMENTS,
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
];

// 👉 What each kind of upload allows. `who`: "hr" (company files: people with
// company.branding), "self_or_hr" (the person it belongs to, or people
// with people.private), "signing" (signing.send), "self_or_timeoff" (the person, or people with
// timeoff.manage), "self_or_documents" (the person, or people with
// documents.people) or "documents" (documents.manage). `image` sets how
// storeImage() resizes it.
const UPLOAD_RULES = {
  logo: {
    bucket: "public",
    owner: "company",
    who: "hr",
    types: [...IMAGES, "image/svg+xml"],
    maxMb: 2,
    image: { height: 512, format: "png" },
  },
  icon: {
    bucket: "public",
    owner: "company",
    who: "hr",
    types: [...IMAGES, "image/svg+xml"],
    maxMb: 2,
    image: { square: 256, format: "png" },
  },
  login_photo: {
    bucket: "public",
    owner: "company",
    who: "hr",
    types: IMAGES,
    maxMb: 5,
    image: { width: 1920, format: "jpeg" },
  },
  avatar: {
    bucket: "private",
    owner: "user",
    who: "self_or_hr",
    types: IMAGES,
    maxMb: 2,
    image: { square: 256, format: "jpeg", cover: true },
  },
  // A personal document (helpers/documents.js decides who sees each one;
  // this only decides who can upload for whom)
  document: {
    bucket: "private",
    owner: "user",
    who: "self_or_documents",
    types: [...OFFICE, ...IMAGES],
    maxMb: 20,
  },
  // A company document or a new version of one
  company_document: {
    bucket: "private",
    owner: "company",
    who: "documents",
    types: [...OFFICE, ...IMAGES],
    maxMb: 25,
  },
  // A PDF to send for signing, and the finished copy. Who can open them
  // follows the request (helpers/signing.js), not this rule.
  signing: {
    bucket: "private",
    owner: "company",
    who: "signing",
    types: ["application/pdf"],
    maxMb: 10,
  },
  // Hiring: candidates' CVs and cover letters, and offer letters. They come
  // through the API as base64 (applicants aren't signed in): storeDocument().
  // Who can open them follows the application (helpers/hiring/access.js).
  hiring: {
    bucket: "private",
    owner: "company",
    who: "hiring",
    types: DOCUMENTS,
    maxMb: 3,
  },
  // Screenshots and files sent with a support request (helpers/support.js),
  // through the API as base64. Only whoever sent it, their company's
  // owner or HR, and the StaFlow team see them (that helper decides).
  support: {
    bucket: "private",
    owner: "company",
    who: "support",
    types: [...IMAGES, "application/pdf"],
    maxMb: 5,
  },
  // Evidence for a performance review or an improvement plan check-in.
  // Anyone uploads their own; who can open it follows the review
  // (helpers/performanceAttachments.js), not this rule.
  performance: {
    bucket: "private",
    owner: "user",
    who: "self",
    types: [...DOCUMENTS, "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ...IMAGES],
    maxMb: 10,
  },
  // A time off request's supporting document (a sick note). Who can open
  // it follows the request (helpers/timeOff.js), not this rule.
  time_off: {
    bucket: "private",
    owner: "user",
    who: "self_or_timeoff",
    types: [...DOCUMENTS, ...IMAGES],
    maxMb: 10,
  },
};

const describe = (types) => {
  const labels = [...new Set(types.map((t) => TYPES[t].label))];
  return labels.length > 1 ? `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}` : labels[0];
};

const ruleFor = (area) => {
  const rule = UPLOAD_RULES[area];
  if (!rule) throw new RequestError([{ field: "area", message: "Unknown kind of upload" }]);
  return rule;
};

// Who may upload or read a file of this rule for this owner
function allowed(ctx, rule, ownerId) {
  if (rule.who === "hr") return ctx.can("company.branding");
  if (rule.who === "self_or_hr") return ctx.can("people.private") || Number(ownerId) === Number(ctx.user.id);
  if (rule.who === "self_or_timeoff") return ctx.can("timeoff.manage") || Number(ownerId) === Number(ctx.user.id);
  if (rule.who === "self_or_documents") return ctx.can("documents.people") || Number(ownerId) === Number(ctx.user.id);
  if (rule.who === "documents") return ctx.can("documents.manage");
  if (rule.who === "signing") return ctx.can("signing.send");
  if (rule.who === "hiring") return ctx.can("hiring.manage");
  if (rule.who === "self") return Number(ownerId) === Number(ctx.user.id);
  return false;
}

const objectPath = (companyId, area, ownerId, ext) =>
  `companies/${companyId}/${area}/${ownerId ?? "company"}/${crypto.randomBytes(12).toString("hex")}.${ext}`;

// Accepts plain base64 or a data URL ("data:image/png;base64,...")
function decodeBase64(data) {
  const raw = `${data ?? ""}`.replace(/^data:[^;]+;base64,/, "").replace(/\s/g, "");
  if (!raw || !/^[A-Za-z0-9+/]*={0,2}$/.test(raw)) return null;
  return Buffer.from(raw, "base64");
}

const cleanName = (name, fallback) =>
  `${name ?? ""}`.replace(/[\u0000-\u001f\\/]/g, "").trim().substring(0, 255) || fallback;

// 👉 SVGs can carry scripts and links out; keep only drawing
let purify;
function sanitizeSvg(buffer) {
  if (!purify) {
    const { JSDOM } = require("jsdom");
    purify = require("dompurify")(new JSDOM("").window);
  }
  const clean = purify.sanitize(buffer.toString("utf-8"), {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["foreignObject", "a", "image", "use", "style"],
    FORBID_ATTR: ["href", "xlink:href"],
  });
  if (!/<svg[\s>]/i.test(clean)) return null;
  return Buffer.from(clean, "utf-8");
}

// Resizes (and for SVGs, draws) an image to the rule's size and format.
// SVGs are cleaned, then turned into PNG: emails can't show SVG, and a
// PNG can't run anything.
async function processImage(buffer, type, spec) {
  let input = buffer;
  if (type === "image/svg+xml") {
    input = sanitizeSvg(buffer);
    if (!input) return null;
  }
  // density: draw SVGs sharply before scaling
  let img = sharp(input, { density: type === "image/svg+xml" ? 300 : 72, failOn: "error" }).rotate();
  if (spec.square) {
    img = img.resize(spec.square, spec.square, {
      fit: spec.cover ? "cover" : "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
      withoutEnlargement: false,
    });
  } else if (spec.height) {
    img = img.resize({ height: spec.height, withoutEnlargement: true });
  } else if (spec.width) {
    img = img.resize({ width: spec.width, withoutEnlargement: true });
  }
  if (spec.format === "png") img = img.png({ compressionLevel: 9 });
  else img = img.flatten({ background: "#ffffff" }).jpeg({ quality: 82, mozjpeg: true });
  return img.toBuffer();
}

const FORMATS = { png: { type: "image/png", ext: "png" }, jpeg: { type: "image/jpeg", ext: "jpg" } };

/**
 * Stores an image sent as base64: checks it, cleans and resizes it, saves it
 * and returns its `files` row. `input` is { file_name, file_type, data }.
 * The icon also makes a 32px favicon, returned as `favicon`.
 */
async function storeImage(ctx, area, input, ownerId = null) {
  const rule = ruleFor(area);
  if (!rule.image) throw new RequestError([{ field: "area", message: "That isn't an image upload" }]);
  const owner = rule.owner === "user" ? ownerId ?? ctx.user.id : null;
  if (!allowed(ctx, rule, owner)) throw new Error("You can't change this");

  const type = `${input.file_type ?? ""}`.toLowerCase();
  const buffer = decodeBase64(input.data);
  const errors = [];
  if (!rule.types.includes(type)) errors.push({ field: "file_type", message: `Choose a ${describe(rule.types)} image` });
  else if (!buffer || !buffer.length) errors.push({ field: "data", message: "The image is empty or unreadable" });
  else if (buffer.length > rule.maxMb * 1024 * 1024) {
    errors.push({ field: "data", message: `The image must be ${rule.maxMb} MB or smaller` });
  } else if (!TYPES[type].is(buffer)) {
    errors.push({ field: "data", message: `That doesn't look like a real ${TYPES[type].label} file` });
  }
  if (errors.length) throw new RequestError(errors);

  let output;
  try {
    output = await processImage(buffer, type, rule.image);
  } catch {
    output = null;
  }
  if (!output) throw new RequestError([{ field: "data", message: "We couldn't read that image. Try another file." }]);

  const format = FORMATS[rule.image.format];
  const save = async (areaName, bytes, ext, contentType) => {
    const filePath = objectPath(ctx.company.id, areaName, owner, ext);
    await storage.put(rule.bucket, filePath, bytes, contentType);
    return File.create({
      bucket: rule.bucket,
      path: filePath,
      area: areaName,
      owner_type: rule.owner,
      owner_id: owner,
      original_name: cleanName(input.file_name, `${areaName}.${ext}`),
      content_type: contentType,
      size: bytes.length,
      status: "ready",
      uploaded_by: ctx.user.id,
    });
  };

  const file = await save(area, output, format.ext, format.type);
  if (area === "icon") {
    const favicon = await sharp(output).resize(32, 32).png().toBuffer();
    file.favicon = await save("favicon", favicon, "png", "image/png");
  }
  return file;
}

/**
 * Saves a document sent as base64, for uploads that can't go straight to
 * storage (a candidate applying isn't signed in). `input`: { file_name,
 * file_type, data }. `field` names the input in errors (e.g. "cv" gives
 * cv_data). Runs as the company; uploadedBy may be null.
 */
async function storeDocument(area, input, { field = "file", label = "The file", uploadedBy = null } = {}) {
  const rule = ruleFor(area);
  const type = `${input.file_type ?? ""}`.toLowerCase();
  const buffer = decodeBase64(input.data);
  const at = `${field}_data`;
  const errors = [];
  if (!rule.types.includes(type)) errors.push({ field: at, message: `${label} must be a ${describe(rule.types)} file` });
  else if (!buffer || !buffer.length) errors.push({ field: at, message: `${label} is empty or unreadable` });
  else if (buffer.length > rule.maxMb * 1024 * 1024) errors.push({ field: at, message: `${label} must be ${rule.maxMb} MB or smaller` });
  else if (!TYPES[type].is(buffer)) errors.push({ field: at, message: `${label} doesn't look like a real ${TYPES[type].label} file` });
  if (errors.length) throw new RequestError(errors);

  const tenancy = require("../utils/tenancy");
  const filePath = objectPath(tenancy.companyId(), area, null, TYPES[type].ext);
  await storage.put(rule.bucket, filePath, buffer, type);
  return File.create({
    bucket: rule.bucket,
    path: filePath,
    area,
    owner_type: rule.owner,
    owner_id: null,
    original_name: cleanName(input.file_name, `${field}.${TYPES[type].ext}`),
    content_type: type,
    size: buffer.length,
    status: "ready",
    uploaded_by: uploadedBy,
  });
}

// Checks a base64 document without saving it, for checking every field
// before anything is stored. Returns errors ([] when fine).
function checkDocument(area, input, { field = "file", label = "The file" } = {}) {
  const rule = ruleFor(area);
  const type = `${input.file_type ?? ""}`.toLowerCase();
  const buffer = decodeBase64(input.data);
  const at = `${field}_data`;
  if (!rule.types.includes(type)) return [{ field: at, message: `${label} must be a ${describe(rule.types)} file` }];
  if (!buffer || !buffer.length) return [{ field: at, message: `${label} is empty or unreadable` }];
  if (buffer.length > rule.maxMb * 1024 * 1024) return [{ field: at, message: `${label} must be ${rule.maxMb} MB or smaller` }];
  if (!TYPES[type].is(buffer)) return [{ field: at, message: `${label} doesn't look like a real ${TYPES[type].label} file` }];
  return [];
}

/**
 * Step 1 of a direct upload: checks what's coming, records it as pending
 * and returns a short-lived link the browser sends the file to.
 * `input`: { area, file_name, file_type, size, owner_id }
 */
async function requestUpload(ctx, input) {
  const rule = ruleFor(input.area);
  if (rule.image) {
    throw new RequestError([{ field: "area", message: "Images are uploaded through the API, not directly" }]);
  }
  const owner = rule.owner === "user" ? input.owner_id ?? ctx.user.id : null;
  if (!allowed(ctx, rule, owner)) throw new Error("You can't upload this");

  const type = `${input.file_type ?? ""}`.toLowerCase();
  const size = Number(input.size);
  const errors = [];
  if (!rule.types.includes(type)) errors.push({ field: "file_type", message: `Choose a ${describe(rule.types)} file` });
  if (!Number.isInteger(size) || size <= 0) errors.push({ field: "size", message: "The file is empty" });
  else if (size > rule.maxMb * 1024 * 1024) {
    errors.push({ field: "size", message: `The file must be ${rule.maxMb} MB or smaller` });
  }
  if (errors.length) throw new RequestError(errors);

  if (owner && rule.owner === "user") {
    // The owner must be someone in this company (row-level security hides
    // everyone else)
    const { User } = models;
    if (!(await User.findByPk(owner, { attributes: ["id"] }))) throw new Error("Person not found");
  }

  const filePath = objectPath(ctx.company.id, input.area, owner, TYPES[type].ext);
  const file = await File.create({
    bucket: rule.bucket,
    path: filePath,
    area: input.area,
    owner_type: rule.owner,
    owner_id: owner,
    original_name: cleanName(input.file_name, `file.${TYPES[type].ext}`),
    content_type: type,
    size,
    status: "pending",
    uploaded_by: ctx.user.id,
  });
  const upload = await storage.signedUploadUrl(rule.bucket, filePath, {
    contentType: type,
    maxBytes: rule.maxMb * 1024 * 1024,
  });
  return { file, upload };
}

/**
 * Step 2 of a direct upload, once the browser has sent the file: checks the
 * real size and first bytes, then marks it ready. A file that fails is
 * deleted.
 */
async function completeUpload(ctx, fileId) {
  const file = await File.findByPk(fileId);
  if (!file || file.uploaded_by !== ctx.user.id) throw new Error("Upload not found");
  if (file.status === "ready") return file;
  const rule = ruleFor(file.area);

  const stat = await storage.stat(file.bucket, file.path);
  if (!stat) throw new RequestError([{ field: "file", message: "The file didn't arrive. Try uploading it again." }]);

  const reject = async (message) => {
    await storage.remove(file.bucket, file.path);
    await file.destroy();
    throw new RequestError([{ field: "file", message }]);
  };
  if (stat.size > rule.maxMb * 1024 * 1024) await reject(`The file must be ${rule.maxMb} MB or smaller`);
  const head = await storage.readStart(file.bucket, file.path, 2048);
  if (!TYPES[file.content_type]?.is(head)) {
    await reject(`That doesn't look like a real ${TYPES[file.content_type]?.label ?? "supported"} file`);
  }

  await file.update({ status: "ready", size: stat.size });
  return file;
}

// A link to a file: permanent for branding, short-lived for private files
async function fileUrl(file, { minutes = 15 } = {}) {
  if (!file || file.status !== "ready") return null;
  if (file.bucket === "public") return storage.publicUrl(file.path);
  return storage.signedReadUrl(file.path, { minutes, downloadName: file.original_name });
}

// Can this person open this private file?
const canRead = (ctx, file) => allowed(ctx, ruleFor(file.area), file.owner_id);

async function deleteFile(file) {
  if (!file) return;
  await storage.remove(file.bucket, file.path);
  await file.destroy();
}

// Nightly: removes direct uploads that were never completed. Pending rows
// sit in every company, so a narrow lookup finds them and each is then
// deleted while working as its company.
async function cleanupPendingUploads(hours = 24) {
  const { sequelize } = require("../../database/models");
  const tenancy = require("../utils/tenancy");
  const stale = await sequelize.query("SELECT * FROM staflow_stale_uploads(:hours)", {
    replacements: { hours },
    type: sequelize.QueryTypes.SELECT,
  });
  for (const row of stale) {
    await tenancy.runAs({ companyId: row.company_id }, async () => {
      await storage.remove(row.bucket, row.path).catch(() => {});
      await File.destroy({ where: { id: row.id, status: "pending" } });
    });
  }
  return stale.length;
}

module.exports = {
  storeDocument,
  checkDocument,
  objectPath,
  TYPES,
  OFFICE,
  cleanupPendingUploads,
  UPLOAD_RULES,
  decodeBase64,
  sanitizeSvg,
  processImage,
  storeImage,
  requestUpload,
  completeUpload,
  fileUrl,
  canRead,
  deleteFile,
};
