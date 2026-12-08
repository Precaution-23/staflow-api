const { brandColors } = require("./brand");
const { slugTaken, RESERVED_SLUGS, formatEmployeeNumber, assignEmployeeNumber } = require("./companies");
const { isEmail } = require("./auth");

// What HR can change about their company, and the rules for each.

const DATE_FORMATS = ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "D MMM YYYY"];
// 0 Sunday, 1 Monday, 6 Saturday
const WEEK_STARTS = [0, 1, 6];
const THEMES = ["light", "dark", "system"];
// Sign-in page backgrounds, tinted with the brand colour (photo: an upload)
const LOGIN_BACKGROUNDS = ["dots_waves", "waves", "dots", "grid", "plain", "photo"];
const TIMEZONES = new Set(Intl.supportedValuesOf("timeZone"));
const CURRENCIES = new Set(Intl.supportedValuesOf("currency"));
const regionNames = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
// ZZ is "Unknown Region"; AA, QM–QZ and XA–XZ are for private use
const isCountry = (code) =>
  /^[A-Z]{2}$/.test(code) &&
  !/^(ZZ|AA|Q[M-Z]|X[A-Z])$/.test(code) &&
  !!regionNames.of(code);

const blank = (v) => v === null || `${v}`.trim() === "";
const text = (v) => (blank(v) ? null : `${v}`.trim());

/**
 * Checks the fields being changed (only those present in `input`) and
 * returns { values, errors, adjusted } where adjusted says the brand colour
 * was darkened. ctx is the signed-in HR context.
 */
async function checkCompanyChanges(ctx, input) {
  const values = {};
  const errors = [];
  const has = (f) => input[f] !== undefined;
  const fail = (field, message) => errors.push({ field, message });
  let adjusted = false;

  if (has("name")) {
    const v = text(input.name);
    if (!v) fail("name", "Company name is required");
    else if (v.length > 120) fail("name", "Use 120 characters or fewer");
    else values.name = v;
  }
  if (has("legal_name")) {
    const v = text(input.legal_name);
    if (v && v.length > 200) fail("legal_name", "Use 200 characters or fewer");
    else values.legal_name = v;
  }
  if (has("slug")) {
    const v = `${input.slug ?? ""}`.trim().toLowerCase();
    if (ctx.user.role !== "owner") fail("slug", "Only the owner can change the sign-in link");
    else if (!/^[a-z0-9](?:-?[a-z0-9])*$/.test(v) || v.length < 3 || v.length > 50) {
      fail("slug", "Use 3 to 50 lowercase letters, numbers and single hyphens");
    } else if (RESERVED_SLUGS.has(v)) fail("slug", "That one is reserved. Try another.");
    else if (v !== ctx.company.slug && (await slugTaken(v, ctx.company.id))) fail("slug", "Another company uses or has used that link");
    else values.slug = v;
  }
  if (has("country")) {
    const v = `${input.country ?? ""}`.trim().toUpperCase();
    if (!isCountry(v)) fail("country", "Choose a country");
    else values.country = v;
  }
  if (has("timezone")) {
    if (!TIMEZONES.has(input.timezone)) fail("timezone", "Choose a time zone");
    else values.timezone = input.timezone;
  }
  if (has("currency")) {
    const v = `${input.currency ?? ""}`.trim().toUpperCase();
    if (!CURRENCIES.has(v)) fail("currency", "Choose a currency");
    else values.currency = v;
  }
  if (has("date_format")) {
    if (!DATE_FORMATS.includes(input.date_format)) fail("date_format", "Choose a date format");
    else values.date_format = input.date_format;
  }
  if (has("week_start")) {
    if (!WEEK_STARTS.includes(input.week_start)) fail("week_start", "The week starts on Saturday, Sunday or Monday");
    else values.week_start = input.week_start;
  }
  if (has("brand_color")) {
    const colors = brandColors(input.brand_color);
    if (!colors) fail("brand_color", "Choose a colour");
    else {
      values.brand_color = colors.color;
      values.brand_color_dark = colors.dark;
      adjusted = colors.adjusted;
    }
  }
  if (has("login_background")) {
    const v = input.login_background;
    if (!LOGIN_BACKGROUNDS.includes(v)) fail("login_background", "Choose a background");
    else if (v === "photo" && !ctx.company.login_photo_file_id) fail("login_background", "Upload a photo first");
    else values.login_background = v;
  }
  if (has("welcome_message")) {
    const v = text(input.welcome_message);
    if (v && v.length > 500) fail("welcome_message", "Use 500 characters or fewer");
    else values.welcome_message = v;
  }
  if (has("default_theme")) {
    if (!THEMES.includes(input.default_theme)) fail("default_theme", "Choose light, dark or system");
    else values.default_theme = input.default_theme;
  }
  if (has("employee_number_prefix")) {
    const v = `${input.employee_number_prefix ?? ""}`.trim().toUpperCase();
    if (!/^[A-Z0-9/-]{0,10}$/.test(v)) fail("employee_number_prefix", "Use up to 10 letters, numbers, - or /");
    else values.employee_number_prefix = v;
  }
  if (has("employee_number_padding")) {
    const v = input.employee_number_padding;
    if (!Number.isInteger(v) || v < 1 || v > 8) fail("employee_number_padding", "Use 1 to 8 digits");
    else values.employee_number_padding = v;
  }
  if (has("employee_number_next")) {
    const v = input.employee_number_next;
    if (!Number.isInteger(v) || v < 1 || v > 99999999) fail("employee_number_next", "Use a number from 1");
    else values.employee_number_next = v;
  }
  for (const f of ["show_birthdays", "show_anniversaries"]) {
    if (has(f)) values[f] = !!input[f];
  }
  if (has("email_footer")) {
    const v = text(input.email_footer);
    if (v && v.length > 1000) fail("email_footer", "Use 1,000 characters or fewer");
    else values.email_footer = v;
  }
  if (has("reply_to_email")) {
    const v = text(input.reply_to_email);
    if (v && !isEmail(v)) fail("reply_to_email", "Enter a valid email address");
    else values.reply_to_email = v ? v.toLowerCase() : null;
  }

  return { values, errors, adjusted };
}

module.exports = {
  DATE_FORMATS,
  WEEK_STARTS,
  THEMES,
  LOGIN_BACKGROUNDS,
  RESERVED_SLUGS,
  checkCompanyChanges,
  formatEmployeeNumber,
  assignEmployeeNumber,
};
