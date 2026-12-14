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
    manager_digest: { ...nnBool, description: "Managers and HR get a morning email about the last working day" },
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
    auto_closed: { ...nnBool, description: "Nobody clocked out, so it was closed at the end of the work day", resolve: (e) => !!e.auto_closed },
    corrected: { ...nnBool, description: "Made or changed by an approved correction", resolve: (e) => !!e.corrected_by },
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
    auto_closed: { ...nnBool, description: "A clock-out the daily job made" },
    entries: { type: list(AttendanceEntryType) },
  }),
});

const userOf = (field = "user_id") => ({
  type: lazyUser(),
  resolve: (r) => r.user ?? (r[field] ? models().User.findByPk(r[field]) : null),
});
const models = () => require("../../../database/models").models;
// people.js requires much; loaded when the schema is built
const lazyUser = () => require("./people").UserType;

const STATUS = "present, late, left_early, on_leave, holiday, weekend, not_started, upcoming, not_in (today, not clocked in) or absent";

const AttendanceCellType = new GraphQLObjectType({
  name: "AttendanceCell",
  description: "A person's day: their status, and their clock-ins if any",
  fields: () => ({
    user: { ...userOf(), type: new GraphQLNonNull(lazyUser()) },
    date: nnStr,
    status: { ...nnStr, description: STATUS },
    first_in: iso("first_in"),
    last_out: iso("last_out"),
    open: nnBool,
    minutes: nnInt,
    workday: nnBool,
    late: nnBool,
    left_early: nnBool,
    away: nnBool,
    auto_closed: nnBool,
    leave_type: { ...str, description: "The kind of leave they're on" },
    holiday: { ...str, description: "The public holiday's name" },
    clocks: { ...nnInt, description: "How many clock-ins", resolve: (c) => c.entries.length },
    in_where: { ...str, description: "Where they first clocked in", resolve: (c) => c.entries[0]?.in_where ?? null },
    in_site: {
      ...str,
      resolve: async (c) => {
        const id = c.entries[0]?.in_site_id;
        return id ? ((await models().AttendanceSite.findByPk(id))?.name ?? null) : null;
      },
    },
    entries: { type: list(AttendanceEntryType) },
  }),
});

const AttendanceTodayType = new GraphQLObjectType({
  name: "AttendanceToday",
  fields: () => ({
    date: nnStr,
    holiday: str,
    counts: {
      type: new GraphQLNonNull(
        new GraphQLObjectType({
          name: "AttendanceTodayCounts",
          fields: { people: nnInt, in: { ...nnInt, description: "Clocked in now" }, clocked: { ...nnInt, description: "Clocked in today at all" }, late: nnInt, not_in: { ...nnInt, description: "Not clocked in on a working day (not in yet, or absent)" }, on_leave: nnInt, away: nnInt },
        }),
      ),
    },
    people: { type: list(AttendanceCellType) },
  }),
});

const AttendanceRegisterType = new GraphQLObjectType({
  name: "AttendanceRegister",
  fields: () => ({
    days: {
      type: list(
        new GraphQLObjectType({
          name: "AttendanceRegisterDay",
          fields: { date: nnStr, workday: nnBool, holiday: str },
        }),
      ),
    },
    people: {
      type: list(
        new GraphQLObjectType({
          name: "AttendanceRegisterRow",
          fields: () => ({
            user: { type: new GraphQLNonNull(lazyUser()) },
            cells: { type: list(AttendanceCellType) },
            totals: {
              type: new GraphQLNonNull(
                new GraphQLObjectType({
                  name: "AttendanceRegisterTotals",
                  fields: {
                    present: { ...nnInt, description: "Days with a clock-in" },
                    late: nnInt,
                    left_early: nnInt,
                    absent: nnInt,
                    on_leave: nnInt,
                    minutes: nnInt,
                  },
                }),
              ),
            },
          }),
        }),
      ),
    },
  }),
});

const AttendanceCorrectionType = new GraphQLObjectType({
  name: "AttendanceCorrection",
  description: "A request to fix a day's clock-in or out",
  fields: () => ({
    id: { type: new GraphQLNonNull(GraphQLID) },
    user: { ...userOf(), type: new GraphQLNonNull(lazyUser()) },
    date: nnStr,
    entry_id: { type: GraphQLID, description: "The clock-in to change; none: add one" },
    clock_in_at: iso("clock_in_at"),
    clock_out_at: iso("clock_out_at"),
    reason: nnStr,
    status: { ...nnStr, description: "pending, approved, declined or cancelled" },
    approver: { ...userOf("approver_id"), description: "Their manager; none: HR" },
    decided_by: userOf("decided_by"),
    decided_at: iso("decided_at"),
    decision_note: str,
    createdAt: iso("createdAt"),
    can_decide: {
      ...nnBool,
      resolve: async (c, _, context) => require("../../helpers/attendanceTeam").canDecide(await context(), c),
    },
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

module.exports = {
  AttendanceSettingsType,
  AttendanceSiteType,
  AttendanceEntryType,
  AttendanceDayType,
  AttendanceNowType,
  AttendanceCellType,
  AttendanceTodayType,
  AttendanceRegisterType,
  AttendanceCorrectionType,
};
