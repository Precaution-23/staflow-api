const {
  GraphQLObjectType,
  GraphQLNonNull,
  GraphQLList,
  GraphQLID,
  GraphQLInt,
  GraphQLFloat,
  GraphQLString,
  GraphQLBoolean,
} = require("graphql");
const { models } = require("../../../database/models");
const { UserType, DepartmentType } = require("./people");
const { fileUrl } = require("../../helpers/files");
const timeOff = require("../../helpers/timeOff");

const { User, File } = models;

const str = { type: GraphQLString };
const nnStr = { type: new GraphQLNonNull(GraphQLString) };
const nnBool = { type: new GraphQLNonNull(GraphQLBoolean) };
const nnId = { type: new GraphQLNonNull(GraphQLID) };
const nnFloat = { type: new GraphQLNonNull(GraphQLFloat) };
const list = (t) => new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(t)));
const iso = (field) => ({ type: GraphQLString, resolve: (r) => r[field]?.toISOString() ?? null });
const person = (field) => ({ type: UserType, resolve: (r) => (r[field] ? User.findByPk(r[field]) : null) });

const TimeOffSettingsType = new GraphQLObjectType({
  name: "TimeOffSettings",
  fields: () => ({
    working_days: { type: list(GraphQLInt), description: "ISO weekdays: 1 Monday … 7 Sunday", resolve: (s) => s.working_days.map(Number) },
    leave_year: { ...nnStr, description: "anniversary (from each person's start date) or calendar (1 Jan to 31 Dec)" },
    two_step: { ...nnBool, description: "HR confirms after the manager approves" },
  }),
});

const TimeOffTypeType = new GraphQLObjectType({
  name: "TimeOffType",
  description: "A kind of leave and its rules",
  fields: () => ({
    id: nnId,
    name: nnStr,
    description: str,
    color: nnStr,
    day_count: { ...nnStr, description: "working or calendar" },
    days_per_year: { type: GraphQLFloat, description: "Null: no yearly allowance" },
    requires_approval: nnBool,
    document_after_days: { type: GraphQLFloat, description: "A document is needed over this many days; null never, 0 always" },
    min_notice_days: { type: new GraphQLNonNull(GraphQLInt) },
    max_days_per_request: { type: GraphQLFloat },
    allow_backdate: nnBool,
    allow_half_day: nnBool,
    remind_unused: nnBool,
    active: nnBool,
    position: { type: new GraphQLNonNull(GraphQLInt) },
    in_use: {
      ...nnBool,
      description: "Has requests or adjustments, so it can only be archived, not deleted",
      resolve: async (t) =>
        (await models.TimeOffRequest.count({ where: { type_id: t.id } })) + (await models.TimeOffAdjustment.count({ where: { type_id: t.id } })) > 0,
    },
  }),
});

const HolidayType = new GraphQLObjectType({
  name: "PublicHoliday",
  description: "A holiday on one date; a repeating one is listed once per year it falls in",
  fields: () => ({
    id: nnId,
    date: nnStr,
    name: nnStr,
    recurring: nnBool,
    starts_on: { ...nnStr, description: "Repeating: the first date it applies" },
  }),
});

const DayCountType = new GraphQLObjectType({
  name: "TimeOffDayCount",
  fields: () => ({
    days: nnFloat,
    holidays: { type: list(HolidayCountType) },
    non_working_days: { type: new GraphQLNonNull(GraphQLInt) },
    balance: { type: BalanceType, description: "The type's balance in the leave year the start date is in" },
  }),
});

const HolidayCountType = new GraphQLObjectType({
  name: "TimeOffDayCountHoliday",
  fields: () => ({ date: nnStr, name: nnStr }),
});

const BalanceType = new GraphQLObjectType({
  name: "TimeOffBalance",
  fields: () => ({
    type: { type: new GraphQLNonNull(TimeOffTypeType) },
    year_start: nnStr,
    year_end: nnStr,
    allowance: { type: GraphQLFloat, description: "Null: no yearly allowance" },
    part_year: { ...nnBool, description: "Calendar years: cut because they started during the year" },
    extra: { ...nnFloat, description: "Days HR added (or took away) this leave year" },
    used: nnFloat,
    pending: nnFloat,
    left: { type: GraphQLFloat },
    available: { type: GraphQLFloat, description: "Left, less pending requests: what a new request can use" },
  }),
});

const BalancesType = new GraphQLObjectType({
  name: "TimeOffBalances",
  fields: () => ({
    user_id: nnId,
    leave_year: nnStr,
    start_date: str,
    year_start: { type: GraphQLString, description: "Null when there's no leave year (anniversary years with no start date)" },
    year_end: str,
    balances: { type: list(BalanceType) },
  }),
});

const AdjustmentType = new GraphQLObjectType({
  name: "TimeOffAdjustment",
  fields: () => ({
    id: nnId,
    type: { type: new GraphQLNonNull(TimeOffTypeType), resolve: (a) => a.type ?? a.getType() },
    year_start: nnStr,
    days: { ...nnFloat, description: "Negative takes days away" },
    reason: nnStr,
    created_by: person("created_by"),
    createdAt: iso("createdAt"),
  }),
});

const RequestType = new GraphQLObjectType({
  name: "TimeOffRequest",
  fields: () => ({
    id: nnId,
    user: { type: new GraphQLNonNull(UserType), resolve: (r) => r.user ?? User.findByPk(r.user_id) },
    type: { type: new GraphQLNonNull(TimeOffTypeType), resolve: (r) => r.type ?? r.getType() },
    start_date: nnStr,
    end_date: nnStr,
    start_half_day: nnBool,
    end_half_day: nnBool,
    days: nnFloat,
    reason: str,
    status: { ...nnStr, description: "pending, approved, declined, withdrawn or cancelled" },
    approver: { ...person("approver_id"), description: "Who decides it now; null while pending means HR" },
    waiting_on: {
      type: GraphQLString,
      description: "Pending: manager (their approver) or hr (the HR queue, after the manager in two steps)",
      resolve: (r) => (r.status !== "pending" ? null : r.approver_id ? "manager" : "hr"),
    },
    manager_approved_by: person("manager_approved_by"),
    manager_approved_at: iso("manager_approved_at"),
    manager_note: str,
    decided_by: person("decided_by"),
    decided_at: iso("decided_at"),
    decision_note: str,
    cancelled_by: person("cancelled_by"),
    cancelled_at: iso("cancelled_at"),
    created_by: person("created_by"),
    recorded: { ...nnBool, description: "Someone else filed it for them", resolve: (r) => Number(r.created_by) !== Number(r.user_id) },
    document_name: {
      type: GraphQLString,
      resolve: async (r) => (r.document_file_id ? (await File.findByPk(r.document_file_id))?.original_name ?? null : null),
    },
    document_url: {
      type: GraphQLString,
      description: "A link that works for 15 minutes, for whoever can see the request",
      resolve: async (r) => (r.document_file_id ? fileUrl(await File.findByPk(r.document_file_id)) : null),
    },
    can_decide: { ...nnBool, resolve: async (r, _, c) => timeOff.canDecide(await c(), r) },
    can_withdraw: {
      ...nnBool,
      resolve: async (r, _, c) => r.status === "pending" && Number(r.user_id) === Number((await c()).user.id),
    },
    can_cancel: {
      ...nnBool,
      resolve: async (r, _, c) => {
        const ctx = await c();
        return timeOff.canCancel(ctx, r, timeOff.todayIn(ctx.company));
      },
    },
    can_reassign: { ...nnBool, resolve: async (r, _, c) => timeOff.canReassign(await c(), r) },
    clashes: {
      type: list(AbsenceType),
      description: "Others in their main department off on any of these days (for approvers)",
      resolve: async (r, _, c) => require("../../helpers/timeOffTeam").teamClashes(await c(), r),
    },
    createdAt: iso("createdAt"),
  }),
});

const RequestPageType = new GraphQLObjectType({
  name: "TimeOffRequestPage",
  fields: () => ({ total: { type: new GraphQLNonNull(GraphQLInt) }, items: { type: list(RequestType) } }),
});

const AbsenceType = new GraphQLObjectType({
  name: "TimeOffAbsence",
  description: "Someone off. type and status are null when the viewer may only see that they're off.",
  fields: () => ({
    id: { ...nnId, resolve: (a) => a.request.id },
    user: { type: new GraphQLNonNull(UserType) },
    department: { type: DepartmentType },
    start_date: { ...nnStr, resolve: (a) => a.request.start_date },
    end_date: { ...nnStr, resolve: (a) => a.request.end_date },
    start_half_day: { ...nnBool, resolve: (a) => a.request.start_half_day },
    end_half_day: { ...nnBool, resolve: (a) => a.request.end_half_day },
    days: { ...nnFloat, resolve: (a) => a.request.days },
    status: { ...nnStr, resolve: (a) => a.request.status },
    type: { type: TimeOffTypeType, resolve: (a) => (a.details ? a.request.type : null) },
  }),
});

module.exports = {
  TimeOffSettingsType,
  TimeOffTypeType,
  HolidayType,
  DayCountType,
  BalanceType,
  BalancesType,
  AdjustmentType,
  RequestType,
  RequestPageType,
  AbsenceType,
};

// 👉 Inputs

const { GraphQLInputObjectType } = require("graphql");

const TimeOffTypeInput = new GraphQLInputObjectType({
  name: "TimeOffTypeInput",
  description: "Only the fields sent change; send null to clear one that can be empty",
  fields: {
    name: { type: GraphQLString },
    description: { type: GraphQLString },
    color: { type: GraphQLString, description: "#RRGGBB" },
    day_count: { type: GraphQLString, description: "working or calendar" },
    days_per_year: { type: GraphQLFloat, description: "Null for no yearly allowance" },
    requires_approval: { type: GraphQLBoolean },
    document_after_days: { type: GraphQLFloat, description: "Null never, 0 always" },
    min_notice_days: { type: GraphQLInt },
    max_days_per_request: { type: GraphQLFloat, description: "Null for no limit" },
    allow_backdate: { type: GraphQLBoolean },
    allow_half_day: { type: GraphQLBoolean },
    remind_unused: { type: GraphQLBoolean, description: "Email people 30 and 7 days before their leave year ends if they have days left" },
    active: { type: GraphQLBoolean, description: "False archives it" },
  },
});

const TimeOffRequestInput = new GraphQLInputObjectType({
  name: "TimeOffRequestInput",
  fields: {
    type_id: { type: new GraphQLNonNull(GraphQLID) },
    start_date: { type: new GraphQLNonNull(GraphQLString), description: "YYYY-MM-DD" },
    end_date: { type: new GraphQLNonNull(GraphQLString), description: "YYYY-MM-DD" },
    start_half_day: { type: GraphQLBoolean, description: "Starts at midday" },
    end_half_day: { type: GraphQLBoolean, description: "Ends at midday" },
    reason: { type: GraphQLString },
    document_file_id: { type: GraphQLID, description: "From requestUpload(area: \"time_off\") and completeUpload" },
  },
});

module.exports.TimeOffTypeInput = TimeOffTypeInput;
module.exports.TimeOffRequestInput = TimeOffRequestInput;
