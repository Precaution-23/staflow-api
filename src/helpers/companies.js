const { sequelize, models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const RequestError = require("../utils/RequestError");

const { Company, User } = models;

// 👉 Addresses: each company works at <slug>.staflow.app

// Turns text into address form: "Acme Ghana Ltd." → "acme-ghana-ltd"
const slugify = (name) =>
  `${name ?? ""}`
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .substring(0, 50)
    .replace(/-+$/, "") || "company";

// Names no company can have: StaFlow's own addresses, and words people
// could mistake for StaFlow (no "login.staflow.app")
const RESERVED_SLUGS = new Set([
  "login", "signup", "sign-up", "signin", "sign-in", "invite", "verify-email", "forgot-password",
  "reset-password", "api", "admin", "app", "www", "help", "support", "settings", "people",
  "departments", "dashboard", "profile", "staflow", "files", "graphql", "setup", "billing", "finish-signup",
  "careers", "hiring", "interview-panels", "handoff",
  "mail", "email", "smtp", "imap", "pop", "ftp", "ns", "ns1", "ns2", "dns", "mx", "cdn", "static",
  "assets", "media", "img", "images", "uploads", "status", "blog", "docs", "dev", "staging", "test",
  "demo", "beta", "preview", "portal", "account", "accounts", "my", "secure", "auth", "sso", "id",
  "hello", "team", "info", "contact", "sales", "pay", "payments", "security", "abuse", "postmaster",
  "webmail", "root", "system", "official",
]);

// Words skipped when making an address from a name: "The Kente Group" → kente
const FILLER = new Set([
  "the", "messrs", "ltd", "limited", "company", "co", "group", "inc", "incorporated", "llc", "plc",
  "and", "of",
]);

// 2 to 50 lowercase letters and numbers, single hyphens between
const ADDRESS_FORMAT = /^[a-z0-9](?:-?[a-z0-9])*$/;
const MIN_ADDRESS = 2;

// Why an address can't be used as typed, or null
function addressProblem(v) {
  if (!v) return "Enter an address";
  if (v.length < MIN_ADDRESS || v.length > 50 || !ADDRESS_FORMAT.test(v)) {
    return `Use ${MIN_ADDRESS} to 50 lowercase letters and numbers, with single hyphens between`;
  }
  if (RESERVED_SLUGS.has(v)) return "That one is reserved. Try another.";
  return null;
}

// The name's words, filler left out ("Messrs Kofi & Sons Ltd" → kofi, sons).
// All filler ("The Group") keeps them all.
function nameWords(name) {
  const all = slugify(name).split("-").filter(Boolean);
  const kept = all.filter((w) => !FILLER.has(w));
  return kept.length ? kept : all;
}

const usable = (v) => !addressProblem(v);

// The addresses to try, in order: the first word, the first two, the whole
// name. Never a number added on.
function addressCandidates(name) {
  const words = nameWords(name);
  const list = [words[0], words.slice(0, 2).join("-"), words.join("-")]
    .map((v) => slugify(v))
    .filter(usable);
  return [...new Set(list)];
}

// Used by a company now, or once used by another one (old links keep
// working, so they stay that company's). companyId may take back its own.
const slugTaken = async (slug, companyId = null) => {
  if (RESERVED_SLUGS.has(slug)) return true;
  const [[row]] = await sequelize.query("SELECT staflow_slug_taken(:slug, :companyId) AS taken", {
    replacements: { slug, companyId },
  });
  return row.taken;
};

// The first free address for a name, or null when they're all taken (the
// company then picks one: addressSuggestions)
async function freeSlug(name) {
  for (const slug of addressCandidates(name)) {
    if (!(await slugTaken(slug))) return slug;
  }
  return null;
}

// Free addresses to offer when the name's own are taken, made from the
// name and the country: kentelabs, kente-accra, kente-hq. Never numbers.
async function addressSuggestions(name, { country, city, companyId = null, limit = 4 } = {}) {
  const words = nameWords(name);
  const [first] = words;
  const place = (v) => slugify(v ?? "").split("-")[0];
  let countryName = "";
  try {
    countryName = country ? new Intl.DisplayNames(["en"], { type: "region" }).of(country) : "";
  } catch {
    countryName = "";
  }
  const ideas = [
    words.slice(0, 2).join(""),
    words.join(""),
    city && `${first}-${place(city)}`,
    `${first}-hq`,
    countryName && `${first}-${place(countryName)}`,
    `${first}-team`,
    `${first}-works`,
    `team-${first}`,
    `${first}-${words.slice(1).join("-")}-hq`,
    `${first}-office`,
  ]
    .filter(Boolean)
    .map((v) => slugify(v))
    .filter(usable);
  const out = [];
  for (const v of new Set(ideas)) {
    if (out.length >= limit) break;
    if (!(await slugTaken(v, companyId))) out.push(v);
  }
  return out;
}

/**
 * Checks an address someone typed (sign-up's picker, an address change).
 * Returns { address, problem } with the address cleaned up.
 */
async function checkAddress(input, { companyId = null } = {}) {
  const address = `${input ?? ""}`.trim().toLowerCase().replace(/\.staflow\.app$/, "");
  const problem = addressProblem(address);
  if (problem) return { address, problem };
  if (await slugTaken(address, companyId)) return { address, problem: "Another company has that address. Try another." };
  return { address, problem: null };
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
    if (!slug) throw new RequestError([{ field: "address", message: "Choose an address for your company" }]);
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
  nameWords,
  addressCandidates,
  addressProblem,
  addressSuggestions,
  checkAddress,
  freeSlug,
  slugTaken,
  createCompany,
  formatEmployeeNumber,
  assignEmployeeNumber,
};
