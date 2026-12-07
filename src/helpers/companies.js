const { sequelize, models } = require("../../database/models");
const tenancy = require("../utils/tenancy");

const { Company, User } = models;

// Turns a company name into a URL slug: "Acme Ghana Ltd." → "acme-ghana-ltd"
const slugify = (name) =>
  `${name ?? ""}`
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .substring(0, 50) || "company";

const slugTaken = async (slug) => {
  const [[row]] = await sequelize.query("SELECT staflow_slug_taken(:slug) AS taken", {
    replacements: { slug },
  });
  return row.taken;
};

// A free slug based on the name: acme, then acme-2, acme-3, …
async function freeSlug(name) {
  const base = slugify(name);
  for (let n = 1; n < 100; n += 1) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!(await slugTaken(slug))) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/**
 * Creates a company and its first user (the owner) in one transaction, and
 * returns { company, owner }.
 *
 * Row-level security only lets a company's rows in while the connection is
 * working for that company, so the id is taken from the sequence first and
 * set for the transaction before anything is inserted.
 */
async function createCompany(companyValues, ownerValues) {
  return sequelize.transaction(async (transaction) => {
    const [[{ id }]] = await sequelize.query("SELECT nextval('companies_id_seq') AS id", {
      transaction,
    });
    await tenancy.setTransactionCompany(sequelize, id, transaction);

    const slug = companyValues.slug || (await freeSlug(companyValues.name));
    const company = await Company.create({ ...companyValues, id, slug }, { transaction });
    const owner = await User.create(
      { ...ownerValues, company_id: id, role: "owner" },
      { transaction },
    );
    return { company, owner };
  });
}

module.exports = { slugify, freeSlug, slugTaken, createCompany };
