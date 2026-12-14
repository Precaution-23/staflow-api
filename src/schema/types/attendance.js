const { GraphQLObjectType, GraphQLNonNull, GraphQLList, GraphQLID, GraphQLInt, GraphQLFloat, GraphQLString, GraphQLBoolean } = require("graphql");

const str = { type: GraphQLString };
const nnStr = { type: new GraphQLNonNull(GraphQLString) };
const nnInt = { type: new GraphQLNonNull(GraphQLInt) };
const nnBool = { type: new GraphQLNonNull(GraphQLBoolean) };
const list = (t) => new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(t)));
const iso = (field) => ({ type: GraphQLString, resolve: (r) => (r[field] ? new Date(r[field]).toISOString() : null) });
const num = (field) => ({ type: GraphQLFloat, resolve: (r) => (r[field] == null ? null : Number(r[field])) });

const AttendanceSettingsType = new GraphQLObjectType({
  name: "AttendanceSettings",
  fields: () => ({
    start_time: { ...nnStr, description: "When the work day starts, HH:MM in the company's time zone" },
    end_time: { ...nnStr, description: "When the work day ends, HH:MM" },
    grace_minutes: { ...nnInt, description: "Minutes after the start before someone is late (and before the end, leaving early)" },
    allow_away: { ...nnBool, description: "People can clock in away from the offices; it's flagged" },
    office_networks: {
      type: list(GraphQLString),
      description: "IP addresses or ranges that count as the office. Only for attendance.settings",
      resolve: async (s, _, context) => ((await context()).can("attendance.settings") ? s.office_networks : []),
    },
    my_ip: {
      type: GraphQLString,
      description: "The address this request came from, to add the network you're on. Only for attendance.settings",
      resolve: async (_, __, context) => ((await context()).can("attendance.settings") ? (context.ip || "").replace(/^::ffff:/, "") || null : null),
    },
  }),
});

const AttendanceSiteType = new GraphQLObjectType({
  name: "AttendanceSite",
  description: "An office people clock in at",
  fields: () => ({
    id: { type: new GraphQLNonNull(GraphQLID) },
    name: nnStr,
    latitude: { type: new GraphQLNonNull(GraphQLFloat), resolve: (s) => Number(s.latitude) },
    longitude: { type: new GraphQLNonNull(GraphQLFloat), resolve: (s) => Number(s.longitude) },
    radius_m: { ...nnInt, description: "How far from the point counts as at the office, in metres" },
    active: nnBool,
  }),
});

const placeFields = (side) => ({
  [`${side}_where`]: { ...str, description: "site, network, away or unknown" },
  [`${side}_site`]: {
    type: GraphQLString,
    description: "The office's name",
    resolve: async (e) => {
      const id = e[`${side}_site_id`];
      if (!id) return null;
      const { models } = require("../../../database/models");
      return (await models.AttendanceSite.findByPk(id))?.name ?? null;
    },
  },
  [`${side}_latitude`]: num(`${side}_latitude`),
  [`${side}_longitude`]: num(`${side}_longitude`),
});

const AttendanceEntryType = new GraphQLObjectType({
  name: "AttendanceEntry",
  description: "A clock-in, and its clock-out once there is one",
  fields: () => ({
    id: { type: new GraphQLNonNull(GraphQLID) },
    date: { ...nnStr, description: "The company-local date of the clock-in" },
    clock_in_at: iso("clock_in_at"),
    clock_out_at: iso("clock_out_at"),
    ...placeFields("in"),
    ...placeFields("out"),
    note: str,
  }),
});

const AttendanceDayType = new GraphQLObjectType({
  name: "AttendanceDay",
  fields: () => ({
    date: nnStr,
    first_in: iso("first_in"),
    last_out: iso("last_out"),
    open: { ...nnBool, description: "Still clocked in" },
    minutes: { ...nnInt, description: "Minutes worked, counting an open entry up to now" },
    workday: nnBool,
    late: nnBool,
    left_early: nnBool,
    away: { ...nnBool, description: "A clock-in or out away from the offices" },
    entries: { type: list(AttendanceEntryType) },
  }),
});

const AttendanceNowType = new GraphQLObjectType({
  name: "AttendanceNow",
  fields: () => ({
    clocked_in: { type: AttendanceEntryType, description: "The open entry, if clocked in" },
    today: nnStr,
    minutes_today: nnInt,
    late: nnBool,
    entries: { type: list(AttendanceEntryType) },
  }),
});

module.exports = { AttendanceSettingsType, AttendanceSiteType, AttendanceEntryType, AttendanceDayType, AttendanceNowType };
