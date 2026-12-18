require("dotenv").config({ path: __dirname + "/../../.env", quiet: true });
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

// Where files live. Two buckets:
// - public: branding (logo, icon, favicon, sign-in photo), which must load
//   in emails and before anyone signs in
// - private: everything else, read through short-lived signed links
//
// STORAGE_DRIVER=gcs uses Google Cloud Storage (GCS_PUBLIC_BUCKET,
// GCS_PRIVATE_BUCKET). STORAGE_DRIVER=local (the default) keeps files under
// uploads/, with links the API itself signs and serves (src/routes/files.js),
// so the app runs with no cloud account.
//
// Every driver offers the same calls:
//   put(bucket, path, buffer, contentType)
//   publicUrl(path)                          (public bucket only)
//   signedReadUrl(path, { minutes, downloadName })   (private bucket)
//   signedUploadUrl(bucket, path, { contentType, maxBytes, minutes })
//     → { url, method, headers }
//   stat(bucket, path) → { size, contentType } or null
//   readStart(bucket, path, bytes) → Buffer (the first bytes, to check type)
//   read(bucket, path) → Buffer (the whole file, e.g. a PDF to sign)
//   remove(bucket, path)

const apiUrl = () => (process.env.API_URL || "http://localhost:3010").replace(/\/+$/, "");
const SECRET = process.env.FILE_LINK_SECRET || process.env.JWT_SECRET || "";

// A Content-Disposition for a file name. Headers must be plain ASCII, so
// names like "Résumé.pdf" or "Report – May.pdf" get an ASCII fallback plus
// the real name in UTF-8 (RFC 6266), which every browser uses.
const disposition = (name) => {
  const clean = `${name}`.replace(/["\\\r\n]/g, "");
  const ascii = clean.normalize("NFKD").replace(/[\u2013\u2014]/g, "-").replace(/[^\x20-\x7e]/g, "");
  return `inline; filename="${ascii || "file"}"; filename*=UTF-8''${encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
};

// 👉 Local driver
const ROOT = path.resolve(__dirname, process.env.NODE_ENV === "test" ? "../../uploads-test" : "../../uploads");
const localPath = (bucket, objectPath) => {
  const full = path.resolve(ROOT, bucket, objectPath);
  // Never outside uploads/<bucket>
  if (!full.startsWith(path.join(ROOT, bucket) + path.sep)) throw new Error("Bad file path");
  return full;
};

const sign = (payload) => {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = crypto.createHmac("sha256", SECRET).update(body).digest("base64url");
  return `${body}.${mac}`;
};

// The payload of a link token, or null if it's forged or expired
const verify = (token) => {
  const [body, mac] = `${token ?? ""}`.split(".");
  if (!body || !mac) return null;
  const expected = crypto.createHmac("sha256", SECRET).update(body).digest("base64url");
  if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString());
    return payload.exp > Date.now() ? payload : null;
  } catch {
    return null;
  }
};

const local = {
  name: "local",
  root: ROOT,
  localPath,
  verify,

  async put(bucket, objectPath, buffer, contentType) {
    const full = localPath(bucket, objectPath);
    await fs.promises.mkdir(path.dirname(full), { recursive: true });
    await fs.promises.writeFile(full, buffer);
    await fs.promises.writeFile(`${full}.type`, contentType);
  },

  publicUrl: (objectPath) => `${apiUrl()}/files/public/${objectPath}`,

  async signedReadUrl(objectPath, { minutes = 15, downloadName } = {}) {
    const token = sign({ a: "read", p: objectPath, n: downloadName, exp: Date.now() + minutes * 60000 });
    return `${apiUrl()}/files/private?token=${token}`;
  },

  async signedUploadUrl(bucket, objectPath, { contentType, maxBytes, minutes = 10 }) {
    const token = sign({ a: "put", b: bucket, p: objectPath, t: contentType, max: maxBytes, exp: Date.now() + minutes * 60000 });
    return { url: `${apiUrl()}/files/upload?token=${token}`, method: "PUT", headers: { "Content-Type": contentType } };
  },

  async stat(bucket, objectPath) {
    try {
      const full = localPath(bucket, objectPath);
      const { size } = await fs.promises.stat(full);
      const contentType = await fs.promises.readFile(`${full}.type`, "utf-8").catch(() => null);
      return { size, contentType };
    } catch {
      return null;
    }
  },

  async readStart(bucket, objectPath, bytes) {
    const handle = await fs.promises.open(localPath(bucket, objectPath), "r");
    try {
      const buffer = Buffer.alloc(bytes);
      const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  },

  read: (bucket, objectPath) => fs.promises.readFile(localPath(bucket, objectPath)),

  async remove(bucket, objectPath) {
    const full = localPath(bucket, objectPath);
    await fs.promises.rm(full, { force: true });
    await fs.promises.rm(`${full}.type`, { force: true });
  },
};

// 👉 Google Cloud Storage driver
let gcsClient;
const gcsBucket = (bucket) => {
  if (!gcsClient) {
    const { Storage } = require("@google-cloud/storage");
    gcsClient = new Storage(
      process.env.GCS_KEY_FILE ? { keyFilename: path.resolve(__dirname, "../..", process.env.GCS_KEY_FILE) } : {},
    );
  }
  const name = bucket === "public" ? process.env.GCS_PUBLIC_BUCKET : process.env.GCS_PRIVATE_BUCKET;
  if (!name) throw new Error(`GCS_${bucket.toUpperCase()}_BUCKET is not set`);
  return gcsClient.bucket(name);
};

const gcs = {
  name: "gcs",

  async put(bucket, objectPath, buffer, contentType) {
    await gcsBucket(bucket).file(objectPath).save(buffer, {
      resumable: false,
      metadata: {
        contentType,
        // Branding files never change in place (new uploads get new names)
        cacheControl: bucket === "public" ? "public, max-age=31536000, immutable" : "private, no-store",
      },
    });
  },

  publicUrl: (objectPath) =>
    `https://storage.googleapis.com/${process.env.GCS_PUBLIC_BUCKET}/${objectPath}`,

  async signedReadUrl(objectPath, { minutes = 15, downloadName } = {}) {
    const [url] = await gcsBucket("private")
      .file(objectPath)
      .getSignedUrl({
        version: "v4",
        action: "read",
        expires: Date.now() + minutes * 60000,
        ...(downloadName
          ? { responseDisposition: disposition(downloadName) }
          : {}),
      });
    return url;
  },

  async signedUploadUrl(bucket, objectPath, { contentType, maxBytes, minutes = 10 }) {
    const range = `0,${maxBytes}`;
    const [url] = await gcsBucket(bucket)
      .file(objectPath)
      .getSignedUrl({
        version: "v4",
        action: "write",
        expires: Date.now() + minutes * 60000,
        contentType,
        // Cloud Storage refuses anything bigger
        extensionHeaders: { "x-goog-content-length-range": range },
      });
    return {
      url,
      method: "PUT",
      headers: { "Content-Type": contentType, "x-goog-content-length-range": range },
    };
  },

  async stat(bucket, objectPath) {
    try {
      const [meta] = await gcsBucket(bucket).file(objectPath).getMetadata();
      return { size: Number(meta.size), contentType: meta.contentType };
    } catch (e) {
      if (e.code === 404) return null;
      throw e;
    }
  },

  async readStart(bucket, objectPath, bytes) {
    const [buffer] = await gcsBucket(bucket).file(objectPath).download({ start: 0, end: bytes - 1 });
    return buffer;
  },

  async read(bucket, objectPath) {
    const [buffer] = await gcsBucket(bucket).file(objectPath).download();
    return buffer;
  },

  async remove(bucket, objectPath) {
    await gcsBucket(bucket).file(objectPath).delete({ ignoreNotFound: true });
  },
};

module.exports = process.env.STORAGE_DRIVER === "gcs" ? gcs : local;
module.exports.drivers = { local, gcs };
module.exports.disposition = disposition;
