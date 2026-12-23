const express = require("express");
const { sequelize, models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const { appIcon, SIZES } = require("../helpers/appIcon");

// What a phone needs to install a company's StaFlow as an app from its own
// address (kente.staflow.app), with the company's name, colour and icon.
// Open to anyone, like the company's sign-in page, and shows no more.
//   GET /app/manifest.webmanifest
//   GET /app/icon-192.png, icon-512.png, icon-180.png (iPhones)
//   GET /app/icon-512-maskable.png
const router = express.Router();

// The company whose address the request came to, or null
async function companyOf(req) {
  let site;
  try {
    site = new URL(process.env.WEB_URL).host.toLowerCase();
  } catch {
    return null;
  }
  const host = `${req.get("host") ?? ""}`.toLowerCase();
  if (!host.endsWith(`.${site}`)) return null;
  const slug = host.slice(0, -(site.length + 1));
  if (!/^[a-z0-9-]+$/.test(slug) || slug === "admin") return null;
  const [[row]] = await sequelize.query("SELECT staflow_company_by_slug(:slug) AS id", { replacements: { slug } });
  if (!row?.id) return null;
  return tenancy.runAs({ companyId: row.id }, async () => {
    const company = await models.Company.findByPk(row.id);
    const file = company?.icon_file_id ? await models.File.findByPk(company.icon_file_id) : null;
    return company && { company, file };
  });
}

router.get("/manifest.webmanifest", async (req, res) => {
  const found = await companyOf(req);
  if (!found) return res.status(404).end();
  const { company, file } = found;
  // A new icon, name or colour gives the icons a new address
  const v = encodeURIComponent(`${file?.id ?? "i"}-${company.brand_color.replace("#", "")}-${company.name.length}`);
  const icon = (size, maskable) => ({
    src: `/app/icon-${size}${maskable ? "-maskable" : ""}.png?v=${v}`,
    sizes: `${size}x${size}`,
    type: "image/png",
    purpose: maskable ? "maskable" : "any",
  });
  res.set("Cache-Control", "no-cache");
  return res.type("application/manifest+json").send(
    JSON.stringify({
      id: "/",
      name: company.name,
      short_name: company.name.length <= 12 ? company.name : company.name.split(/\s+/)[0].slice(0, 12),
      description: `${company.name} on StaFlow`,
      start_url: "/dashboard",
      scope: "/",
      display: "standalone",
      background_color: "#ffffff",
      theme_color: company.brand_color,
      icons: [icon(192), icon(512), icon(512, true)],
    }),
  );
});

router.get("/:file", async (req, res) => {
  const m = /^icon-(\d+)(-maskable)?\.png$/.exec(req.params.file);
  if (!m || !SIZES.includes(Number(m[1]))) return res.status(404).end();
  const found = await companyOf(req);
  if (!found) return res.status(404).end();
  const png = await appIcon(found.company, found.file, Number(m[1]), !!m[2]);
  res.set("Cache-Control", "public, max-age=86400");
  return res.type("png").send(png);
});

module.exports = router;
