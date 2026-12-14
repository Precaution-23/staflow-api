const net = require("net");
const { Op } = require("sequelize");
const { models } = require("../../database/models");
const RequestError = require("../utils/RequestError");

const { AttendanceSetting, AttendanceSite, AttendanceEntry, TimeOffSetting } = models;

// 👉 Attendance: clocking in and out.
//
// Each clock-in and clock-out records where the person was:
// - "site": within one of the company's offices (Settings › Attendance),
//   from the browser's location
// - "network": on an office network (an IP address or range), for desk
//   staff whose browser has no location
// - "away": a location that's at none of the offices
// - "unknown": no location and not on an office network, or the company
//   hasn't set up any offices yet
// Away and unknown clock-ins are allowed and flagged, unless HR turns
// allow_away off; with no offices set up, nothing is checked.
//
// Times are kept as instants; `date`, lateness and leaving early use the
// company's time zone.

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_NETWORKS = 20;
// A phone's location can be off by this much without counting as away
const ACCURACY_ALLOWANCE_M = 50;

const blank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const minutesOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const zone = (company) => company?.timezone || "Africa/Accra";

// The company-local date (YYYY-MM-DD) and minutes past midnight of an instant
function local(instant, company) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone(company),
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

const todayIn = (company, now = new Date()) => local(now, company).date;

// The instant a company-local date and HH:MM time happens
function instantOf(date, hhmm, company) {
  const guess = new Date(`${date}T${hhmm}:00Z`);
  const l = local(guess, company);
  const dayShift = Math.round((Date.parse(`${l.date}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86400000);
  const offset = dayShift * 1440 + l.minutes - minutesOf(hhmm);
  return new Date(guess.getTime() - offset * 60000);
}

// Metres between two points (haversine)
function distance(lat1, lng1, lat2, lng2) {
  const rad = (d) => (d * Math.PI) / 180;
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}

// An IPv4/IPv6 address or a CIDR range, or null if it's neither
function parseNetwork(value) {
  const [address, bits, extra] = `${value}`.trim().split("/");
  const family = net.isIP(address);
  if (!family || extra !== undefined) return null;
  const max = family === 4 ? 32 : 128;
  const prefix = bits === undefined ? max : /^\d+$/.test(bits) ? Number(bits) : NaN;
  if (!(prefix >= 0 && prefix <= max)) return null;
  return { address, prefix, type: family === 4 ? "ipv4" : "ipv6" };
}

function onNetwork(ip, networks) {
  if (!ip || !networks?.length) return false;
  const clean = ip.replace(/^::ffff:/, "");
  const type = net.isIP(clean) === 6 ? "ipv6" : "ipv4";
  const list = new net.BlockList();
  for (const n of networks.map(parseNetwork).filter(Boolean)) list.addSubnet(n.address, n.prefix, n.type);
  return list.check(clean, type);
}

// 👉 Settings

const settings = (options) => AttendanceSetting.current(options);

/** Checks changed settings: only what's sent. Returns the values to save. */
function checkSettings(input, current) {
  const values = {};
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  for (const f of ["start_time", "end_time"]) {
    if (input[f] == null) continue;
    if (!TIME.test(`${input[f]}`.trim())) fail(f, "Use a time like 08:30");
    else values[f] = `${input[f]}`.trim();
  }
  const start = values.start_time ?? current.start_time;
  const end = values.end_time ?? current.end_time;
  if (!errors.length && minutesOf(end) <= minutesOf(start)) fail("end_time", "The day must end after it starts");
  if (input.grace_minutes != null) {
    const g = Number(input.grace_minutes);
    if (!Number.isInteger(g) || g < 0 || g > 120) fail("grace_minutes", "Use 0 to 120 minutes");
    else values.grace_minutes = g;
  }
  if (input.allow_away != null) values.allow_away = !!input.allow_away;
  if (input.manager_digest != null) values.manager_digest = !!input.manager_digest;
  if (input.office_networks != null) {
    const list = [...new Set(input.office_networks.map((n) => `${n}`.trim()).filter(Boolean))];
    const bad = list.filter((n) => !parseNetwork(n));
    if (bad.length) fail("office_networks", `${bad.join(", ")} ${bad.length === 1 ? "isn't an IP address or range" : "aren't IP addresses or ranges"}`);
    else if (list.length > MAX_NETWORKS) fail("office_networks", `Use ${MAX_NETWORKS} networks or fewer`);
    else values.office_networks = list;
  }
  if (errors.length) throw new RequestError(errors);
  return values;
}

async function updateSettings(input, userId) {
  const current = await settings();
  return current.update({ ...checkSettings(input, current), updated_by: userId });
}

// 👉 Offices

const sites = () => AttendanceSite.findAll({ order: [["name", "ASC"]] });

async function saveSite(input) {
  const site = input.id ? await AttendanceSite.findByPk(input.id) : null;
  if (input.id && !site) throw new RequestError([{ field: "id", message: "That office no longer exists" }]);
  const values = {};
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  if (!site || input.name !== undefined) {
    if (blank(input.name)) fail("name", "Name is required");
    else if (input.name.trim().length > 120) fail("name", "Use 120 characters or fewer");
    else values.name = input.name.trim();
  }
  for (const [f, max] of [["latitude", 90], ["longitude", 180]]) {
    if (site && input[f] == null) continue;
    const v = Number(input[f]);
    if (input[f] == null || !Number.isFinite(v) || Math.abs(v) > max) fail(f, `Enter a ${f} between -${max} and ${max}`);
    else values[f] = Math.round(v * 1e6) / 1e6;
  }
  if (input.radius_m != null) {
    const r = Number(input.radius_m);
    if (!Number.isInteger(r) || r < 25 || r > 5000) fail("radius_m", "Use 25 to 5,000 metres");
    else values.radius_m = r;
  }
  if (input.active != null) values.active = !!input.active;
  if (errors.length) throw new RequestError(errors);
  return site ? site.update(values) : AttendanceSite.create(values);
}

async function deleteSite(id) {
  const site = await AttendanceSite.findByPk(id);
  if (!site) throw new RequestError([{ field: "id", message: "That office no longer exists" }]);
  await site.destroy();
  return true;
}

// 👉 Clocking in and out

/** Where someone is: { where, site_id } */
async function place({ latitude, longitude, accuracy, ip }, config) {
  const offices = (await sites()).filter((s) => s.active);
  const hasLocation = Number.isFinite(latitude) && Number.isFinite(longitude);
  if (hasLocation && offices.length) {
    const allowance = Math.min(Math.max(accuracy || 0, 0), ACCURACY_ALLOWANCE_M);
    const near = offices
      .map((s) => ({ s, d: distance(latitude, longitude, Number(s.latitude), Number(s.longitude)) }))
      .filter(({ s, d }) => d <= s.radius_m + allowance)
      .sort((a, b) => a.d - b.d)[0];
    if (near) return { where: "site", site_id: near.s.id };
  }
  if (onNetwork(ip, config.office_networks)) return { where: "network", site_id: null };
  if (!offices.length && !config.office_networks.length) return { where: "unknown", site_id: null };
  return { where: hasLocation ? "away" : "unknown", site_id: null };
}

const atOffice = (where, config, officesSetUp) => where === "site" || where === "network" || (!officesSetUp && where === "unknown");

function readLocation(input) {
  const num = (v) => (v == null || v === "" ? null : Number(v));
  const latitude = num(input.latitude);
  const longitude = num(input.longitude);
  const accuracy = num(input.accuracy);
  const errors = [];
  if (latitude != null && !(Math.abs(latitude) <= 90)) errors.push({ field: "latitude", message: "That location isn't valid" });
  if (longitude != null && !(Math.abs(longitude) <= 180)) errors.push({ field: "longitude", message: "That location isn't valid" });
  if ((latitude == null) !== (longitude == null)) errors.push({ field: "latitude", message: "Send both latitude and longitude" });
  if (errors.length) throw new RequestError(errors);
  return { latitude, longitude, accuracy: Number.isFinite(accuracy) ? Math.round(accuracy) : null };
}

async function officesSetUp(config) {
  return config.office_networks.length > 0 || (await AttendanceSite.count({ where: { active: true } })) > 0;
}

// The checks clocking in and out share: where they are, and whether that's allowed
async function locate(input, ip) {
  const config = await settings();
  const loc = readLocation(input);
  const found = await place({ ...loc, ip }, config);
  const setUp = await officesSetUp(config);
  const away = !atOffice(found.where, config, setUp);
  if (away && !config.allow_away) {
    throw new RequestError([
      {
        field: "location",
        message:
          found.where === "unknown"
            ? "Your location is needed to clock in. Allow location in your browser, or connect to the office network"
            : "You're not at an office. Clock in when you get there",
      },
    ]);
  }
  return { loc, found };
}

const sideValues = (side, loc, found, ip) => ({
  [`${side}_latitude`]: loc.latitude,
  [`${side}_longitude`]: loc.longitude,
  [`${side}_accuracy_m`]: loc.accuracy,
  [`${side}_site_id`]: found.site_id,
  [`${side}_where`]: found.where,
  [`${side}_ip`]: ip ? `${ip}`.slice(0, 64) : null,
});

const openEntry = (userId) => AttendanceEntry.findOne({ where: { user_id: userId, clock_out_at: null } });

async function clockIn(ctx, input, ip, now = new Date()) {
  if (await openEntry(ctx.user.id)) throw new RequestError([{ field: "clock", message: "You're already clocked in" }]);
  const { loc, found } = await locate(input, ip);
  try {
    return await AttendanceEntry.create({
      user_id: ctx.user.id,
      date: todayIn(ctx.company, now),
      clock_in_at: now,
      note: blank(input.note) ? null : `${input.note}`.trim().slice(0, 500),
      ...sideValues("in", loc, found, ip),
    });
  } catch (e) {
    // Two clock-ins at once: the index lets one through
    if (e.name === "SequelizeUniqueConstraintError") throw new RequestError([{ field: "clock", message: "You're already clocked in" }]);
    throw e;
  }
}

async function clockOut(ctx, input, ip, now = new Date()) {
  const entry = await openEntry(ctx.user.id);
  if (!entry) throw new RequestError([{ field: "clock", message: "You're not clocked in" }]);
  const { loc, found } = await locate(input, ip);
  const note = blank(input.note) ? entry.note : [entry.note, `${input.note}`.trim()].filter(Boolean).join(" · ").slice(0, 500);
  return entry.update({ clock_out_at: now, note, ...sideValues("out", loc, found, ip) });
}

// 👉 Days

const minutesBetween = (a, b) => Math.max(0, Math.round((b - a) / 60000));
// ISO weekday (1 Monday … 7 Sunday) of a YYYY-MM-DD date
const weekdayOf = (date) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

// What days are measured against: work hours and the working week
async function rules() {
  const config = await settings();
  const working = (await TimeOffSetting.current()).working_days.map(Number);
  return { config, working };
}

/**
 * One person's entries for one day (oldest first) as a day: first in, last
 * out, minutes worked, and late or left early by the work hours.
 */
function summarise(date, list, company, { config, working }, now = new Date()) {
  const first = list[0];
  const last = list[list.length - 1];
  const open = !last.clock_out_at;
  const workday = working.includes(weekdayOf(date));
  const outLocal = last.clock_out_at ? local(last.clock_out_at, company) : null;
  const start = minutesOf(config.start_time) + config.grace_minutes;
  const end = minutesOf(config.end_time) - config.grace_minutes;
  return {
    date,
    entries: list,
    first_in: first.clock_in_at,
    last_out: open ? null : last.clock_out_at,
    open,
    minutes: list.reduce((sum, e) => sum + minutesBetween(e.clock_in_at, e.clock_out_at ?? now), 0),
    workday,
    late: workday && local(first.clock_in_at, company).minutes > start,
    // Clocked out on another day counts as staying late, not leaving early;
    // a clock-out the job made isn't theirs, so it isn't leaving early
    left_early: workday && !open && !last.auto_closed && outLocal.date === date && outLocal.minutes < end,
    away: list.some((e) => e.in_where === "away" || e.out_where === "away"),
    auto_closed: list.some((e) => e.auto_closed),
  };
}

// Entries grouped by person, then date: Map(user_id → Map(date → [entries]))
function group(entries) {
  const out = new Map();
  for (const e of entries) {
    const uid = Number(e.user_id);
    if (!out.has(uid)) out.set(uid, new Map());
    const days = out.get(uid);
    if (!days.has(e.date)) days.set(e.date, []);
    days.get(e.date).push(e);
  }
  return out;
}

/** Days with clock-ins for a person, newest first */
async function days(userId, company, { from, to }, now = new Date()) {
  const r = await rules();
  const entries = await AttendanceEntry.findAll({
    where: { user_id: userId, date: { [Op.between]: [from, to] } },
    order: [["clock_in_at", "ASC"]],
  });
  const byDate = group(entries).get(Number(userId)) ?? new Map();
  return [...byDate.entries()].sort(([a], [b]) => (a < b ? 1 : -1)).map(([date, list]) => summarise(date, list, company, r, now));
}

// Right now: the open entry (if any), today's minutes and today's entries
async function now(userId, company, at = new Date()) {
  const today = todayIn(company, at);
  const [day] = await days(userId, company, { from: today, to: today }, at);
  return { clocked_in: await openEntry(userId), today, minutes_today: day?.minutes ?? 0, entries: day?.entries ?? [], late: !!day?.late };
}

module.exports = {
  local,
  todayIn,
  instantOf,
  minutesOf,
  weekdayOf,
  rules,
  summarise,
  group,
  openEntry,
  distance,
  parseNetwork,
  onNetwork,
  settings,
  updateSettings,
  sites,
  saveSite,
  deleteSite,
  clockIn,
  clockOut,
  days,
  now,
};
