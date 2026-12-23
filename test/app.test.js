const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const sharp = require("sharp");
const { resetDb, startServer, makeCompany } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const storage = require("../src/utils/storage");

let api;
let company;
const was = process.env.WEB_URL;

// fetch() won't send another Host
const get = (path, host) =>
  new Promise((resolve, reject) => {
    http
      .get(`${api.url}${path}`, { headers: { Host: host } }, (res) => {
        const parts = [];
        res.on("data", (d) => parts.push(d));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
      })
      .on("error", reject);
  });
const at = () => `${company.slug}.staflow.test`;
const pixel = async (png, x, y) => [...(await sharp(png).removeAlpha().extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer())];

before(async () => {
  process.env.WEB_URL = "https://staflow.test";
  await resetDb();
  api = await startServer();
  const made = await makeCompany("Kente");
  const user = made.user ?? made.owner;
  company = await tenancy.runAs({ companyId: user.company_id }, () => models.Company.findByPk(user.company_id));
  await tenancy.runAs({ companyId: company.id }, () => company.update({ name: "Kente Labs Limited", brand_color: "#0f766e" }));
});
after(async () => {
  process.env.WEB_URL = was;
  await api.close();
  await sequelize.close();
});

test("a company's address offers its own app", async () => {
  const res = await get("/app/manifest.webmanifest", at());
  assert.equal(res.status, 200);
  assert.match(res.headers["content-type"], /manifest\+json/);
  const m = JSON.parse(res.body);
  assert.equal(m.name, "Kente Labs Limited");
  assert.equal(m.short_name, "Kente");
  assert.equal(m.theme_color, "#0f766e");
  assert.equal(m.start_url, "/dashboard");
  for (const i of m.icons) {
    const icon = await get(i.src, at());
    assert.equal(icon.status, 200);
    const meta = await sharp(icon.body).metadata();
    assert.equal(`${meta.width}x${meta.height}`, i.sizes);
    assert.equal(meta.hasAlpha, false);
  }
});

test("without an icon it's the initials on the brand colour; with one, that icon on white", async () => {
  const letters = await get("/app/icon-180.png", at());
  assert.deepEqual(await pixel(letters.body, 2, 2), [0x0f, 0x76, 0x6e]);
  // The letters sit inside: colour all round the edge, white in the middle
  const { data, info } = await sharp(letters.body).greyscale().threshold(200).raw().toBuffer({ resolveWithObject: true });
  const white = [];
  for (let i = 0; i < info.width * info.height; i += 1) if (data[i * info.channels]) white.push([i % info.width, Math.floor(i / info.width)]);
  assert.ok(white.length > 1000);
  for (const k of [0, 1]) {
    const at = white.map((p) => p[k]);
    const [lo, hi] = [at.reduce((a, b) => Math.min(a, b)), at.reduce((a, b) => Math.max(a, b))];
    assert.ok(lo > 20 && hi < 160 && Math.abs(lo + hi - 180) < 12, `${lo}–${hi}`);
  }
  await tenancy.runAs({ companyId: company.id }, async () => {
    const red = await sharp({ create: { width: 256, height: 256, channels: 3, background: "#ff0000" } }).png().toBuffer();
    await storage.put("public", "t/icon.png", red, "image/png");
    const file = await models.File.create({ company_id: company.id, bucket: "public", path: "t/icon.png", area: "branding", original_name: "i.png", content_type: "image/png", size: red.length, status: "ready" });
    await company.update({ icon_file_id: file.id });
  });
  const icon = await get("/app/icon-180.png", at());
  assert.deepEqual(await pixel(icon.body, 2, 2), [255, 255, 255]);
  assert.deepEqual(await pixel(icon.body, 90, 90), [255, 0, 0]);
});

test("other addresses and sizes have none", async () => {
  for (const host of ["staflow.test", "admin.staflow.test", "nobody.staflow.test", "a.b.staflow.test", "evil.test"]) assert.equal((await get("/app/manifest.webmanifest", host)).status, 404, host);
  assert.equal((await get("/app/icon-4096.png", at())).status, 404);
  assert.equal((await get("/app/../server.js", at())).status, 404);
});
