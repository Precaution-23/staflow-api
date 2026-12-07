const express = require("express");
const fs = require("fs");
const storage = require("../utils/storage");

// Serves files when STORAGE_DRIVER=local. With Cloud Storage, links point
// at the buckets and none of this is used.
//   GET /files/public/<path>        branding, open to anyone
//   GET /files/private?token=…      a private file, with a signed link
//   PUT /files/upload?token=…       a direct upload, with a signed link
const router = express.Router();

if (storage.name === "local") {
  const sendFile = (res, full, contentType, downloadName) => {
    res.set({
      "Content-Type": contentType || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      // Never run anything a file contains
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    });
    if (downloadName) {
      res.set("Content-Disposition", `inline; filename="${downloadName.replace(/["\\\r\n]/g, "")}"`);
    }
    fs.createReadStream(full)
      .on("error", () => res.status(404).end())
      .pipe(res);
  };

  router.get("/public/*path", async (req, res) => {
    try {
      const objectPath = [].concat(req.params.path).join("/");
      if (objectPath.endsWith(".type")) return res.status(404).end();
      const full = storage.localPath("public", objectPath);
      const type = await fs.promises.readFile(`${full}.type`, "utf-8");
      res.set("Cache-Control", "public, max-age=31536000, immutable");
      return sendFile(res, full, type);
    } catch {
      return res.status(404).end();
    }
  });

  router.get("/private", async (req, res) => {
    const link = storage.verify(req.query.token);
    if (!link || link.a !== "read") return res.status(403).send("This link has expired");
    try {
      const full = storage.localPath("private", link.p);
      const type = await fs.promises.readFile(`${full}.type`, "utf-8");
      res.set("Cache-Control", "private, no-store");
      return sendFile(res, full, type, link.n);
    } catch {
      return res.status(404).end();
    }
  });

  router.put(
    "/upload",
    express.raw({ type: () => true, limit: "20mb" }),
    async (req, res) => {
      const link = storage.verify(req.query.token);
      if (!link || link.a !== "put") return res.status(403).send("This upload link has expired");
      if (`${req.get("content-type")}`.toLowerCase() !== link.t) {
        return res.status(400).send("The file type doesn't match the upload link");
      }
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!body.length) return res.status(400).send("The file is empty");
      if (body.length > link.max) return res.status(413).send("The file is too big");
      await storage.put(link.b, link.p, body, link.t);
      return res.status(200).end();
    },
  );
}

module.exports = router;
