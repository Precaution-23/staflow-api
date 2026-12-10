const { sequelize, models } = require("../../database/models");
const tenancy = require("../utils/tenancy");

const { Company, User } = models;

// Turns a company name into a URL slug: "Acme Ghana Ltd." → "acme-ghana-ltd"
const slugify = (name) =>
  `${name ?? ""}`
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .substring(0, 50) || "company";

// Paths in the web app a company slug can't take
const RESERVED_SLUGS = new Set([
  "login", "signup", "sign-up", "signin", "sign-in", "invite", "verify-email", "forgot-password",
  "reset-password", "api", "admin", "app", "www", "help", "support", "settings", "people",
  "departments", "dashboard", "profile", "staflow", "files", "graphql", "setup", "billing", "finish-signup",
  "careers", "hiring", "interview-panels",
]);

// Used by a company now, or once used by another one (old links keep
// working, so they stay that company's). companyId may take back its own.
const slugTaken = async (slug, companyId = null) => {
  if (RESERVED_SLUGS.has(slug)) return true;
  const [[row]] = await sequelize.query("SELECT staflow_slug_taken(:slug, :companyId) AS taken", {
    replacements: { slug, companyId },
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
      { ...ownerValues, company_id: id, is_owner: true },
      { transaction },
    );
    await assignEmployeeNumber(owner, transaction);
    await require("./roles").createHrAdminRole(id, transaction);
    await require("./timeOffDefaults").seedTimeOff(id, company.country, transaction);
    await require("./evaluation").createDefaultForm(id, transaction);
    return { company, owner };
  });
}

// 👉 Employee numbers: prefix + padded counter, e.g. ACM-0007

const formatEmployeeNumber = (prefix, padding, n) => `${prefix ?? ""}${`${n}`.padStart(padding, "0")}`;

/**
 * Gives a person the company's next employee number, skipping any already
 * taken (HR can set numbers by hand). Runs as the company.
 */
async function assignEmployeeNumber(user, transaction) {
  for (let tries = 0; tries < 50; tries += 1) {
    const [[row]] = await sequelize.query(
      `UPDATE companies SET employee_number_next = employee_number_next + 1
        WHERE id = :id
        RETURNING employee_number_next - 1 AS n, employee_number_prefix AS prefix, employee_number_padding AS padding`,
      { replacements: { id: user.company_id }, transaction },
    );
    if (!row) return null;
    const number = formatEmployeeNumber(row.prefix, row.padding, row.n);
    const taken = await User.count({ where: { employee_number: number }, transaction });
    if (!taken) {
      await user.update({ employee_number: number }, { transaction });
      return number;
    }
  }
  return null;
}

module.exports = {
  RESERVED_SLUGS,
  slugify,
  freeSlug,
  slugTaken,
  createCompany,
  formatEmployeeNumber,
  assignEmployeeNumber,
};
