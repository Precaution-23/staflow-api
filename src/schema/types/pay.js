const { GraphQLObjectType, GraphQLInputObjectType, GraphQLNonNull, GraphQLID, GraphQLInt, GraphQLFloat, GraphQLString, GraphQLBoolean, GraphQLList } = require("graphql");
const { models } = require("../../../database/models");
const { UserType } = require("./people");
const pay = require("../../helpers/pay");

const { User, Benefit, UserBenefit } = models;

// Pay and benefits

const nn = (type) => new GraphQLNonNull(type);
const list = (type) => nn(new GraphQLList(nn(type)));
const iso = (field) => ({ type: GraphQLString, resolve: (r) => (r[field] ? new Date(r[field]).toISOString() : null) });

const CompensationFieldType = new GraphQLObjectType({
  name: "CompensationField",
  fields: {
    id: { type: nn(GraphQLID) },
    label: { type: nn(GraphQLString) },
    type: { type: nn(GraphQLString), description: pay.FIELD_TYPES.join(" | ") },
    options: { type: list(GraphQLString), description: "For choice fields" },
    required: { type: nn(GraphQLBoolean) },
    position: { type: nn(GraphQLInt) },
    active: { type: nn(GraphQLBoolean) },
  },
});

const CompensationValueType = new GraphQLObjectType({
  name: "CompensationValue",
  description: "An extra field's value, as it was when recorded",
  fields: {
    field_id: { type: nn(GraphQLID) },
    label: { type: nn(GraphQLString) },
    type: { type: nn(GraphQLString) },
    value: { type: GraphQLString, resolve: (v) => (v.value === null || v.value === undefined ? null : String(v.value)) },
  },
});

const CompensationType = new GraphQLObjectType({
  name: "Compensation",
  fields: {
    id: { type: nn(GraphQLID) },
    user_id: { type: nn(GraphQLID) },
    effective_date: { type: GraphQLString, description: "YYYY-MM-DD; empty: from when it was recorded" },
    starts_on: { type: nn(GraphQLString), resolve: (r) => pay.startsOn(r) },
    pay_schedule: { type: nn(GraphQLString), description: pay.PAY_SCHEDULES.join(" | ") },
    pay_type: { type: nn(GraphQLString), description: pay.PAY_TYPES.join(" | ") },
    pay_rate: { type: nn(GraphQLFloat), resolve: (r) => Number(r.pay_rate) },
    currency: { type: nn(GraphQLString) },
    pay_per: { type: nn(GraphQLString), description: pay.PAY_PERS.join(" | ") },
    overtime_status: { type: nn(GraphQLString), description: pay.OVERTIME_STATUSES.join(" | ") },
    change_reason: { type: GraphQLString, description: pay.CHANGE_REASONS.join(" | ") },
    comment: { type: GraphQLString },
    custom_values: { type: list(CompensationValueType) },
    created_by: { type: UserType, resolve: (r) => (r.created_by ? User.findByPk(r.created_by) : null) },
    createdAt: iso("createdAt"),
  },
});

const CompensationHistoryType = new GraphQLObjectType({
  name: "CompensationHistory",
  fields: {
    current: { type: CompensationType, description: "In force today" },
    upcoming: { type: CompensationType, description: "The next one dated after today" },
    history: { type: list(CompensationType), description: "Newest first" },
  },
});

const BenefitType = new GraphQLObjectType({
  name: "Benefit",
  fields: {
    id: { type: nn(GraphQLID) },
    name: { type: nn(GraphQLString) },
    category: { type: nn(GraphQLString), description: pay.CATEGORIES.join(" | ") },
    provider: { type: GraphQLString },
    description: { type: GraphQLString },
    active: { type: nn(GraphQLBoolean) },
    enrolled_count: {
      type: nn(GraphQLInt),
      description: "People covered today",
      resolve: async (b) => (await UserBenefit.findAll({ where: { benefit_id: b.id } })).filter((ub) => pay.covering(ub)).length,
    },
  },
});

const UserBenefitType = new GraphQLObjectType({
  name: "UserBenefit",
  fields: {
    id: { type: nn(GraphQLID) },
    user: { type: nn(UserType), resolve: (r) => User.findByPk(r.user_id) },
    benefit: { type: nn(BenefitType), resolve: (r) => Benefit.findByPk(r.benefit_id) },
    reference: { type: GraphQLString, description: "Membership or policy number" },
    coverage_start: { type: GraphQLString },
    coverage_end: { type: GraphQLString },
    covering: { type: nn(GraphQLBoolean), description: "Covers them today", resolve: (r) => pay.covering(r) },
    dependants: { type: GraphQLString },
    notes: { type: GraphQLString },
  },
});

const PayRowType = new GraphQLObjectType({
  name: "PayRow",
  fields: {
    user: { type: nn(UserType) },
    current: { type: CompensationType },
    upcoming: { type: CompensationType },
    benefit_count: { type: nn(GraphQLInt) },
  },
});

const CompensationValueInput = new GraphQLInputObjectType({
  name: "CompensationValueInput",
  fields: { field_id: { type: nn(GraphQLID) }, value: { type: GraphQLString } },
});

const CompensationInput = new GraphQLInputObjectType({
  name: "CompensationInput",
  fields: {
    user_id: { type: GraphQLID, description: "When recording" },
    effective_date: { type: GraphQLString },
    pay_schedule: { type: GraphQLString },
    pay_type: { type: GraphQLString },
    pay_rate: { type: GraphQLFloat },
    currency: { type: GraphQLString, description: "Empty: the company's currency" },
    pay_per: { type: GraphQLString },
    overtime_status: { type: GraphQLString },
    change_reason: { type: GraphQLString },
    comment: { type: GraphQLString },
    custom_values: { type: new GraphQLList(nn(CompensationValueInput)) },
    job_application_offer_id: { type: GraphQLID, description: "The accepted offer it comes from" },
  },
});

const CompensationFieldInput = new GraphQLInputObjectType({
  name: "CompensationFieldInput",
  fields: {
    label: { type: GraphQLString },
    type: { type: GraphQLString, description: "When creating; can't change" },
    options: { type: new GraphQLList(nn(GraphQLString)) },
    required: { type: GraphQLBoolean },
    active: { type: GraphQLBoolean, description: "false archives it" },
  },
});

const BenefitInput = new GraphQLInputObjectType({
  name: "BenefitInput",
  fields: {
    name: { type: GraphQLString },
    category: { type: GraphQLString },
    provider: { type: GraphQLString },
    description: { type: GraphQLString },
    active: { type: GraphQLBoolean, description: "false archives it" },
  },
});

const UserBenefitInput = new GraphQLInputObjectType({
  name: "UserBenefitInput",
  fields: {
    user_id: { type: GraphQLID, description: "When enrolling" },
    benefit_id: { type: GraphQLID, description: "When enrolling" },
    reference: { type: GraphQLString },
    coverage_start: { type: GraphQLString },
    coverage_end: { type: GraphQLString },
    dependants: { type: GraphQLString },
    notes: { type: GraphQLString },
  },
});

module.exports = {
  CompensationFieldType,
  CompensationType,
  CompensationHistoryType,
  BenefitType,
  UserBenefitType,
  PayRowType,
  CompensationInput,
  CompensationFieldInput,
  BenefitInput,
  UserBenefitInput,
};
