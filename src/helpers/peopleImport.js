const moment = require("moment");
const { sequelize, models } = require("../../database/models");
const auth = require("./auth");
const { checkProfile, checkEmergencyContact } = require("./people");
const { assignEmployeeNumber } = require("./companies");
const { settlePrimary } = require("./departments");
const { sendInvite } = require("./invites");
const pay = require("./pay");

const { User, Department, DepartmentMember, EmployeeProfile, EmergencyContact, Compensation } = models;

// Bringing staff in from a spreadsheet. The browser reads the file and
// matches its headings to these columns; the API checks every row (a dry
// run for the preview), then adds the new people in one transaction. They
// start active, without a sign-in: HR can email them a sign-in link.
// Rows for people already here (same email or employee number) are skipped.

const MAX_ROWS = 500;

// group: who may fill it in (basics: people.invite and people.edit;
// personal: people.private; salary: pay.manage). aliases: other headings
// people use, matched ignoring case, spaces and punctuation.
const COLUMNS = [
  { key: "first_name", label: "First name", group: "basics", required: true, example: "Kwame", aliases: ["firstname", "given name", "forename", "first names"] },
  { key: "last_name", label: "Last name", group: "basics", required: true, example: "Asante", aliases: ["surname", "lastname", "family name"] },
  { key: "email", label: "Work email", group: "basics", example: "kwame.asante@company.com", help: "Leave empty for staff without an email: they're added but can't sign in", aliases: ["email", "email address", "e-mail", "work email address"] },
  { key: "employee_number", label: "Employee number", group: "basics", example: "", help: "Empty: StaFlow gives the next number", aliases: ["staff id", "staff number", "staff no", "employee id", "employee no", "emp no", "id number"] },
  { key: "job_title", label: "Job title", group: "basics", example: "Driver", aliases: ["title", "position", "designation", "role", "job"] },
  { key: "department", label: "Department", group: "basics", example: "Operations", help: "A new name adds the department", aliases: ["dept", "team", "unit", "section"] },
  { key: "employment_type", label: "Employment type", group: "basics", example: "Full time", help: "Full time, Part time, Contract, Internship or Temporary", aliases: ["type", "contract type", "employment status", "staff type"] },
  { key: "start_date", label: "Start date", group: "basics", example: "15/01/2024", aliases: ["date joined", "joined", "joining date", "hire date", "date of hire", "date employed", "employment date", "date of employment"] },
  { key: "confirmation_date", label: "Confirmation date", group: "basics", example: "", aliases: ["date confirmed", "confirmed"] },
  { key: "work_location", label: "Work location", group: "basics", example: "Head office", aliases: ["location", "office", "station", "work station"] },
  { key: "work_phone", label: "Work phone", group: "basics", example: "", aliases: ["office phone", "work number"] },

  { key: "date_of_birth", label: "Date of birth", group: "personal", example: "02/09/1990", aliases: ["dob", "birth date", "birthday", "date of birth dd mm yyyy"] },
  { key: "gender", label: "Gender", group: "personal", example: "Male", help: "Male or Female", aliases: ["sex"] },
  { key: "marital_status", label: "Marital status", group: "personal", example: "Married", help: "Single, Married, Divorced, Widowed or Separated", aliases: ["marital", "married"] },
  { key: "nationality", label: "Nationality", group: "personal", example: "Ghanaian", aliases: ["citizenship"] },
  { key: "personal_phone", label: "Phone", group: "personal", example: "024 555 0199", aliases: ["phone", "phone number", "mobile", "mobile number", "telephone", "tel", "contact", "contact number", "personal phone"] },
  { key: "personal_email", label: "Personal email", group: "personal", example: "", aliases: ["private email", "home email"] },
  { key: "residential_address", label: "Home address", group: "personal", example: "Kasoa", aliases: ["address", "residential address", "house address", "residence"] },
  { key: "digital_address", label: "Digital address", group: "personal", example: "CX-123-4567", aliases: ["ghana post gps", "gps address", "gps", "ghanapost gps"] },
  { key: "national_id_number", label: "Ghana Card number", group: "personal", example: "GHA-123456789-0", aliases: ["ghana card", "ghana card no", "national id", "national id number", "nia number", "id card"] },
  { key: "social_security_number", label: "SSNIT number", group: "personal", example: "", aliases: ["ssnit", "ssnit no", "social security number", "ssn"] },
  { key: "tax_id", label: "TIN", group: "personal", example: "", aliases: ["tax id", "tin number", "tin no", "gra tin", "taxpayer id"] },
  { key: "emergency_name", label: "Emergency contact name", group: "personal", example: "Abena Asante", aliases: ["next of kin", "next of kin name", "emergency contact", "nok", "nok name"] },
  { key: "emergency_relationship", label: "Emergency contact relationship", group: "personal", example: "Sister", aliases: ["next of kin relationship", "relationship", "nok relationship"] },
  { key: "emergency_phone", label: "Emergency contact phone", group: "personal", example: "020 555 0123", aliases: ["next of kin phone", "next of kin contact", "next of kin number", "emergency phone", "nok phone"] },

  { key: "salary", label: "Monthly basic salary", group: "salary", example: "2500", help: "In the company's currency, before tax", aliases: ["salary", "basic salary", "basic", "basic pay", "monthly salary", "gross salary", "pay"] },
  { key: "salary_from", label: "Salary from", group: "salary", example: "", help: "Empty: their start date, or today", aliases: ["salary date", "salary effective date", "effective date"] },
];
const KEYS = COLUMNS.map((c) => c.key);
const PERSONAL = COLUMNS.filter((c) => c.group === "personal").map((c) => c.key);
const JOB = ["job_title", "employment_type", "start_date", "confirmation_date", "work_location", "work_phone"];

// 👉 Reading what people type

const blank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const squash = (v) => `${v ?? ""}`.toLowerCase().replace(/[^a-z0-9]/g, "");

const CHOICES = {
  employment_type: {
    fulltime: "full_time", full: "full_time", permanent: "full_time", ft: "full_time",
    parttime: "part_time", part: "part_time", pt: "part_time",
    contract: "contract", contractor: "contract", casual: "contract",
    internship: "internship", intern: "internship", nationalservice: "internship", nss: "internship",
    temporary: "temporary", temp: "temporary",
  },
  gender: { male: "male", m: "male", man: "male", female: "female", f: "female", woman: "female" },
  marital_status: { single: "single", married: "married", divorced: "divorced", widowed: "widowed", widow: "widowed", widower: "widowed", separated: "separated" },
};

// A date as typed: 2024-01-15, or day first or month first as the company
// writes dates (15/01/2024), or with the month's name (15 Jan 2024)
function readDate(v, company) {
  const s = `${v}`.trim();
  const dayFirst = !`${company.date_format ?? ""}`.toUpperCase().startsWith("MM");
  // Strict parsing: D takes 1-2 digits but not a leading 0, so list both
  const numeric = [];
  for (const d of ["D", "DD"]) {
    for (const m of ["M", "MM"]) {
      for (const sep of ["/", "-", "."]) {
        for (const y of ["YYYY", "YY"]) numeric.push(dayFirst ? [d, m, y].join(sep) : [m, d, y].join(sep));
      }
    }
  }
  const formats = ["YYYY-MM-DD", "YYYY-M-D", ...numeric, "D MMM YYYY", "D MMMM YYYY", "MMM D, YYYY", "MMMM D, YYYY", "D-MMM-YYYY", "D-MMM-YY", "DD-MMM-YYYY", "DD-MMM-YY"];
  const m = moment(s, formats, true);
  return m.isValid() ? m.format("YYYY-MM-DD") : null;
}

// Spreadsheets drop a phone number's leading 0 (241234567 → 0241234567)
const readPhone = (v) => {
  const s = `${v}`.trim();
  return /^[2-5]\d{8}$/.test(s) ? `0${s}` : s;
};

// 2,500.00 / GH₵2500 / GHS 2500 → 2500
const readMoney = (v) => {
  const s = `${v}`.replace(/gh₵|ghs|ghc|₵|,|\s/gi, "");
  return /^\d+(\.\d+)?$/.test(s) ? Math.round(Number(s) * 100) / 100 : NaN;
};

const dateExample = (company) => (`${company.date_format ?? ""}`.toUpperCase().startsWith("MM") ? "01/31/2027" : "31/01/2027");

// 👉 Checking

/**
 * Checks every row. rows: [{ row, values: { key: text } }], row being the
 * sheet's row number. Returns, for each, { row, status, name, email,
 * errors: [{ field, message }], notes, clean } with status new, existing
 * or error; clean is what would be saved.
 */
async function check(ctx, rows) {
  if (!rows.length) throw new Error("The file has no people in it");
  if (rows.length > MAX_ROWS) throw new Error(`Import up to ${MAX_ROWS} people at a time: split the file`);

  const company = ctx.company;
  const hasPay = require("./plans").modulesOf(company).has("pay");
  const may = {
    basics: ctx.can("people.invite"),
    job: ctx.can("people.edit"),
    personal: ctx.can("people.private"),
    salary: ctx.can("pay.manage"),
    departments: ctx.can("departments.manage"),
  };
  // Who's already here, by email and employee number (row-level security
  // keeps this to the company)
  const everyone = await User.findAll({ attributes: ["id", "email", "employee_number", "first_name", "last_name"] });
  const byEmail = new Map(everyone.filter((u) => u.email).map((u) => [u.email, u]));
  const byNumber = new Map(everyone.filter((u) => u.employee_number).map((u) => [u.employee_number.toUpperCase(), u]));
  const departments = new Map((await Department.findAll({ attributes: ["id", "name"] })).map((d) => [squash(d.name), d]));

  const seenEmails = new Map();
  const seenNumbers = new Map();
  const out = [];
  for (const { row, values: raw } of rows) {
    const v = {};
    for (const k of KEYS) v[k] = blank(raw?.[k]) ? null : `${raw[k]}`.trim();
    const errors = [];
    const notes = [];
    const fail = (field, message) => errors.push({ field, message });
    const name = [v.first_name, v.last_name].filter(Boolean).join(" ") || null;
    const email = v.email ? v.email.toLowerCase() : null;
    const number = v.employee_number ? v.employee_number.toUpperCase() : null;

    // Already here: skipped, whatever else the row says
    const here = (email && byEmail.get(email)) || (number && byNumber.get(number));
    if (here) {
      out.push({ row, status: "existing", name, email, errors: [], notes: [`Already in StaFlow as ${here.first_name} ${here.last_name}`], clean: null });
      continue;
    }

    // Names and email
    if (!v.first_name) fail("first_name", "First name is required");
    else if (v.first_name.length > 80) fail("first_name", "First name: use 80 characters or fewer");
    if (!v.last_name) fail("last_name", "Last name is required");
    else if (v.last_name.length > 80) fail("last_name", "Last name: use 80 characters or fewer");
    if (email) {
      if (!auth.isEmail(email)) fail("email", `${v.email} isn't a valid email`);
      else if (seenEmails.has(email)) fail("email", `${email} is also on row ${seenEmails.get(email)}`);
      else if (await auth.findAccount(email)) fail("email", `${email} already has a StaFlow account at another company`);
      seenEmails.set(email, seenEmails.get(email) ?? row);
    } else notes.push("No email: added, but can't sign in");
    if (number) {
      if (!/^[A-Z0-9/-]{1,30}$/.test(number)) fail("employee_number", "Employee number: use up to 30 letters, numbers, - or /");
      else if (seenNumbers.has(number)) fail("employee_number", `Employee number ${number} is also on row ${seenNumbers.get(number)}`);
      seenNumbers.set(number, seenNumbers.get(number) ?? row);
    }

    // Who may fill in what
    const used = (keys) => keys.some((k) => v[k] !== null);
    if (!may.basics) fail("row", "You don't have permission to add people");
    if (used(JOB) && !may.job) fail("job", "You don't have permission to set job details");
    if (used(PERSONAL) && !may.personal) fail("personal", "You don't have permission to add personal details");
    if (used(["salary", "salary_from"]) && !may.salary) {
      fail("salary", hasPay ? "You don't have permission to record pay" : "Your plan doesn't include Pay & benefits: leave the salary columns empty");
    }

    // Department: an existing one, or a new one
    let department = null;
    if (v.department) {
      const found = departments.get(squash(v.department));
      if (found) department = { id: found.id, name: found.name };
      else if (v.department.length > 120) fail("department", "Department: use 120 characters or fewer");
      else if (!may.departments) fail("department", `There's no ${v.department} department, and you don't have permission to add one`);
      else {
        department = { id: null, name: v.department };
        notes.push(`Adds the ${v.department} department`);
      }
    }

    // Profile: dates and choices read, then the profile's own checks
    const profile = {};
    for (const k of [...JOB, ...PERSONAL.filter((k) => !k.startsWith("emergency_"))]) {
      if (v[k] === null) continue;
      let x = v[k];
      if (["start_date", "confirmation_date", "date_of_birth"].includes(k)) {
        const d = readDate(x, company);
        if (!d) {
          fail(k, `${COLUMNS.find((c) => c.key === k).label}: use a date like ${dateExample(company)}`);
          continue;
        }
        x = d;
      } else if (CHOICES[k]) {
        const c = CHOICES[k][squash(x)];
        if (!c) {
          fail(k, `${COLUMNS.find((c2) => c2.key === k).label}: ${COLUMNS.find((c2) => c2.key === k).help}`);
          continue;
        }
        x = c;
      } else if (["personal_phone", "work_phone"].includes(k)) x = readPhone(x);
      profile[k] = x;
    }
    const checked = checkProfile(profile);
    for (const e of checked.errors) if (!errors.some((x) => x.field === e.field)) fail(e.field, `${COLUMNS.find((c) => c.key === e.field)?.label ?? e.field}: ${e.message}`);

    // Emergency contact: all three, or none
    let contact = null;
    if (used(["emergency_name", "emergency_relationship", "emergency_phone"])) {
      const c = checkEmergencyContact({ name: v.emergency_name, relationship: v.emergency_relationship, phone: v.emergency_phone && readPhone(v.emergency_phone) });
      for (const e of c.errors) fail(`emergency_${e.field}`, `Emergency contact: ${e.message.toLowerCase()}`);
      contact = { ...c.values, is_primary: true };
    }

    // Salary: a monthly entry in Pay & benefits
    let salary = null;
    if (v.salary !== null || v.salary_from !== null) {
      const rate = v.salary === null ? NaN : readMoney(v.salary);
      const from = v.salary_from === null ? null : readDate(v.salary_from, company);
      if (v.salary === null) fail("salary", "Salary from is filled in, but not the salary");
      else if (!Number.isFinite(rate) || rate <= 0) fail("salary", `Monthly basic salary: ${v.salary} isn't an amount`);
      else if (v.salary_from !== null && !from) fail("salary_from", `Salary from: use a date like ${dateExample(company)}`);
      else {
        try {
          salary = pay.cleanEntry(
            {
              pay_schedule: "salary",
              pay_type: profile.employment_type === "part_time" ? "part_time" : "full_time",
              pay_rate: rate,
              pay_per: "month",
              overtime_status: "exempt",
              change_reason: "new_hire",
              effective_date: from ?? checked.values.start_date ?? moment().format("YYYY-MM-DD"),
            },
            { creating: true, currency: company.currency },
          );
        } catch (e) {
          fail("salary", `Salary: ${e.errors?.[0]?.message ?? e.message}`);
        }
      }
    }

    out.push({
      row,
      status: errors.length ? "error" : "new",
      name,
      email,
      errors,
      notes,
      clean: errors.length
        ? null
        : { first_name: v.first_name, last_name: v.last_name, email, employee_number: number, department, profile: checked.values, contact, salary },
    });
  }
  return out;
}

// 👉 Adding

async function add(ctx, checked) {
  const toAdd = checked.filter((r) => r.status === "new");
  return sequelize.transaction(async (transaction) => {
    // New departments first, once each
    const made = new Map();
    for (const r of toAdd) {
      const d = r.clean.department;
      if (!d || d.id) continue;
      const k = squash(d.name);
      if (!made.has(k)) made.set(k, await Department.create({ name: d.name }, { transaction }));
      d.id = made.get(k).id;
    }
    // People with their own numbers first, so StaFlow's numbering skips them
    const users = new Map();
    for (const r of toAdd) {
      const c = r.clean;
      users.set(
        r.row,
        await User.create(
          { first_name: c.first_name, last_name: c.last_name, email: c.email, employee_number: c.employee_number, status: "active", signs_in: false },
          { transaction },
        ),
      );
    }
    for (const r of toAdd) {
      const user = users.get(r.row);
      const c = r.clean;
      if (!c.employee_number) await assignEmployeeNumber(user, transaction);
      if (c.department) {
        await DepartmentMember.create({ department_id: c.department.id, user_id: user.id }, { transaction });
        await settlePrimary(user.id, transaction);
      }
      if (Object.keys(c.profile).length) await EmployeeProfile.create({ ...c.profile, user_id: user.id }, { transaction });
      if (c.contact) await EmergencyContact.create({ ...c.contact, user_id: user.id }, { transaction });
      if (c.salary) await Compensation.create({ ...c.salary, user_id: user.id, custom_values: [], created_by: ctx.user.id }, { transaction });
    }
    return { users, departments: made.size };
  });
}

/**
 * Checks the rows and, unless dryRun, adds the new people. sendLinks:
 * emails a sign-in link to each one with an email.
 */
async function importPeople(ctx, rows, { dryRun = true, sendLinks = false } = {}) {
  ctx.need("people.invite", "add people");
  const checked = await check(ctx, rows);
  const count = (s) => checked.filter((r) => r.status === s).length;
  const result = (extra = {}) => ({
    rows: checked.map(({ clean, ...r }) => ({ ...r, user_id: null })),
    new_count: count("new"),
    existing_count: count("existing"),
    error_count: count("error"),
    added: 0,
    departments_added: 0,
    links_sent: 0,
    ...extra,
  });
  if (dryRun) return result();
  if (count("error")) throw new Error("Some rows have problems: fix them or take them out of the file, then check it again");
  if (!count("new")) throw new Error("Everyone in the file is already in StaFlow");

  const { users, departments } = await add(ctx, checked);
  let links = 0;
  if (sendLinks) {
    for (const user of users.values()) {
      if (!user.email) continue;
      await sendInvite(user, ctx.company, ctx.user);
      links += 1;
    }
  }
  const out = result({ added: users.size, departments_added: departments, links_sent: links });
  for (const r of out.rows) r.user_id = users.get(r.row)?.id ?? null;
  return out;
}

module.exports = { COLUMNS, MAX_ROWS, readDate, readPhone, readMoney, check, importPeople };
