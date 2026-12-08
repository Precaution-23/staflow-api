const moment = require("moment");
const { Op } = require("sequelize");
const { models } = require("../../database/models");
const { isEmail } = require("./auth");

const { User, EmployeeProfile } = models;

// Who can see and change people's records:
// - everyone in the company sees active colleagues' names, job details and
//   departments (the directory)
// - personal details and emergency contacts: only the person, and people
//   with people.private
// - job details and employee numbers: people.edit; roles: roles.manage

const canSeePersonal = (ctx, userId) => ctx.can("people.private") || Number(userId) === Number(ctx.user.id);

/**
 * The person a request is about: userId, or the caller when it's left out.
 * Working on someone else takes one of `permissions` (by default
 * people.private: their personal details, contacts and photo).
 */
async function targetPerson(ctx, userId, permissions = ["people.private"]) {
  if (userId == null || Number(userId) === Number(ctx.user.id)) return ctx.user;
  if (!permissions.some((p) => ctx.can(p))) throw new Error("You can only change your own details");
  const user = await User.findByPk(userId);
  if (!user) throw new Error("Person not found");
  return user;
}

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && moment(v, "YYYY-MM-DD", true).isValid();
const isPhone = (v) => /^\+?[\d\s()-]{6,32}$/.test(v);

/**
 * Checks profile fields being changed (only those present). Values are
 * trimmed; empty strings clear a field. Returns { values, errors }.
 */
function checkProfile(input) {
  const values = {};
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  const fields = [...EmployeeProfile.JOB_FIELDS, ...EmployeeProfile.PERSONAL_FIELDS];
  const lengths = {
    job_title: 120, work_location: 120, nationality: 60, residential_address: 1000, digital_address: 32,
    national_id_number: 32, social_security_number: 32, tax_id: 32, bank_name: 120, bank_branch: 120,
    account_name: 120, account_number: 64,
  };

  for (const field of fields) {
    if (input[field] === undefined) continue;
    const v = input[field] === null ? null : `${input[field]}`.trim() || null;
    values[field] = v;
    if (v === null) continue;

    if (["start_date", "confirmation_date", "date_of_birth"].includes(field) && !isDate(v)) {
      fail(field, "Use a date like 2027-01-31");
    } else if (field === "date_of_birth" && moment().diff(moment(v), "years") < 14) {
      fail(field, "Check the date of birth");
    } else if (field === "employment_type" && !EmployeeProfile.EMPLOYMENT_TYPES.includes(v)) {
      fail(field, "Choose an employment type");
    } else if (field === "gender" && !EmployeeProfile.GENDERS.includes(v)) {
      fail(field, "Choose male or female");
    } else if (field === "marital_status" && !EmployeeProfile.MARITAL_STATUSES.includes(v)) {
      fail(field, "Choose a marital status");
    } else if (["personal_phone", "work_phone"].includes(field) && !isPhone(v)) {
      fail(field, "Enter a phone number, e.g. +233 24 123 4567");
    } else if (field === "personal_email" && !isEmail(v)) {
      fail(field, "Enter a valid email address");
    } else if (lengths[field] && v.length > lengths[field]) {
      fail(field, `Use ${lengths[field]} characters or fewer`);
    }
  }
  const start = values.start_date ?? input.current?.start_date;
  const confirmed = values.confirmation_date ?? input.current?.confirmation_date;
  if (start && confirmed && isDate(start) && isDate(confirmed) && confirmed < start) {
    fail("confirmation_date", "Confirmation can't be before the start date");
  }
  return { values, errors };
}

// Checks an emergency contact's fields (all of them, for add or edit)
function checkEmergencyContact(input) {
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  const t = (v) => (v == null ? null : `${v}`.trim() || null);
  const values = {
    name: t(input.name),
    relationship: t(input.relationship),
    phone: t(input.phone),
    alt_phone: t(input.alt_phone),
    email: t(input.email),
    address: t(input.address),
  };
  if (!values.name) fail("name", "Name is required");
  else if (values.name.length > 120) fail("name", "Use 120 characters or fewer");
  if (!values.relationship) fail("relationship", "Relationship is required");
  else if (values.relationship.length > 60) fail("relationship", "Use 60 characters or fewer");
  if (!values.phone) fail("phone", "Phone number is required");
  else if (!isPhone(values.phone)) fail("phone", "Enter a phone number, e.g. +233 24 123 4567");
  if (values.alt_phone && !isPhone(values.alt_phone)) fail("alt_phone", "Enter a phone number");
  if (values.email && !isEmail(values.email)) fail("email", "Enter a valid email address");
  if (values.address && values.address.length > 1000) fail("address", "Use 1,000 characters or fewer");
  return { values, errors };
}

/**
 * Birthdays and work anniversaries in the next `days` days (today
 * included), as the company's settings allow. Birthdays never give the year.
 */
async function celebrations(company, days = 14) {
  if (!company.show_birthdays && !company.show_anniversaries) return [];
  const today = moment().startOf("day");
  const profiles = await EmployeeProfile.findAll({
    where: {
      [Op.or]: [
        company.show_birthdays ? { date_of_birth: { [Op.ne]: null } } : null,
        company.show_anniversaries ? { start_date: { [Op.ne]: null } } : null,
      ].filter(Boolean),
    },
    include: [{ model: User, where: { status: "active" }, required: true }],
  });

  // The next time this month and day comes round, from today
  const next = (date) => {
    const d = moment(date, "YYYY-MM-DD");
    let on = moment(today).month(d.month()).date(d.date());
    // 29 Feb in a non-leap year: celebrate on 28 Feb
    if (d.month() === 1 && d.date() === 29 && !on.isLeapYear()) on = moment(today).month(1).date(28);
    if (on.isBefore(today)) on.add(1, "year");
    return on;
  };

  const items = [];
  for (const p of profiles) {
    if (company.show_birthdays && p.date_of_birth) {
      const on = next(p.date_of_birth);
      if (on.diff(today, "days") < days) items.push({ user: p.User, kind: "birthday", date: on.format("YYYY-MM-DD"), years: null });
    }
    if (company.show_anniversaries && p.start_date) {
      const on = next(p.start_date);
      const years = on.year() - moment(p.start_date).year();
      if (years > 0 && on.diff(today, "days") < days) {
        items.push({ user: p.User, kind: "anniversary", date: on.format("YYYY-MM-DD"), years });
      }
    }
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || a.user.first_name.localeCompare(b.user.first_name));
}

module.exports = { canSeePersonal, targetPerson, checkProfile, checkEmergencyContact, celebrations };
