const {
  GraphQLObjectType,
  GraphQLNonNull,
  GraphQLList,
  GraphQLID,
  GraphQLInt,
  GraphQLString,
  GraphQLBoolean,
} = require("graphql");
const { models } = require("../../../database/models");
const { FileType } = require("./files");
const { canSeePersonal } = require("../../helpers/people");
const { managerOf, reportsOf } = require("../../helpers/orgChart");

const { User, File, EmployeeProfile, DepartmentMember, Department, EmergencyContact } = models;

const str = { type: GraphQLString };
const nnStr = { type: new GraphQLNonNull(GraphQLString) };
const nnBool = { type: new GraphQLNonNull(GraphQLBoolean) };
const nnId = { type: new GraphQLNonNull(GraphQLID) };
const list = (t) => new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(t)));
const iso = (field) => ({ type: GraphQLString, resolve: (r) => r[field]?.toISOString() ?? null });

// Only for the person themselves and HR; null for anyone else
const personal = (type, resolve) => ({
  type,
  async resolve(user, args, context) {
    const ctx = await context();
    return canSeePersonal(ctx, user.id) ? resolve(user, args, ctx) : null;
  },
});

// (null: loaded with the person, and they have none)
const profileOf = async (user) => {
  if (user.profile !== undefined) return user.profile;
  if (user.page) return (await user.page.profiles()).get(user.id) ?? null;
  return EmployeeProfile.findOne({ where: { user_id: user.id } });
};

const JobType = new GraphQLObjectType({
  name: "Job",
  description: "Job details: everyone in the company sees these",
  fields: () => Object.fromEntries(EmployeeProfile.JOB_FIELDS.map((f) => [f, str])),
});

const ProfileType = new GraphQLObjectType({
  name: "EmployeeProfile",
  description: "Job and personal details: only the person and HR see these",
  fields: () => ({
    ...Object.fromEntries([...EmployeeProfile.JOB_FIELDS, ...EmployeeProfile.PERSONAL_FIELDS].map((f) => [f, str])),
    updatedAt: iso("updatedAt"),
  }),
});

const EmergencyContactType = new GraphQLObjectType({
  name: "EmergencyContact",
  fields: () => ({
    id: nnId,
    name: nnStr,
    relationship: nnStr,
    phone: nnStr,
    alt_phone: str,
    email: str,
    address: str,
    is_primary: nnBool,
  }),
});

const MembershipType = new GraphQLObjectType({
  name: "DepartmentMembership",
  fields: () => ({
    department: { type: new GraphQLNonNull(DepartmentType), resolve: (m) => m.Department ?? Department.findByPk(m.department_id) },
    user: { type: new GraphQLNonNull(UserType), resolve: (m) => m.User ?? User.findByPk(m.user_id) },
    is_lead: nnBool,
    is_primary: nnBool,
  }),
});

const UserType = new GraphQLObjectType({
  name: "User",
  fields: () => ({
    id: nnId,
    email: { ...str, description: "Empty for staff without an email, who can't sign in" },
    first_name: nnStr,
    last_name: nnStr,
    full_name: { ...nnStr, resolve: (u) => u.fullName() },
    initials: { ...nnStr, resolve: (u) => `${u.first_name[0] ?? ""}${u.last_name[0] ?? ""}`.toUpperCase() },
    status: nnStr,
    signs_in: {
      ...nnBool,
      description: "false for staff HR added (imported) who haven't set up a sign-in: active staff who can't sign in yet",
      resolve: (u) => u.signs_in !== false,
    },
    is_owner: { ...nnBool, resolve: (u) => !!u.is_owner },
    roles: {
      type: list(require("./roles").RoleType),
      description: "Their roles; none means they're an employee with no extra permissions",
      resolve: (u) => u.loadRoles(),
    },
    permissions: {
      type: list(GraphQLString),
      description: "Everything they may do: every permission for the owner, otherwise what their roles add up to",
      resolve: (u) => u.permissions(),
    },
    employee_number: str,
    theme: str,
    email_verified: { ...nnBool, resolve: (u) => !!u.email_verified_at },
    avatar: {
      type: FileType,
      resolve: async (u) => {
        if (!u.avatar_file_id) return null;
        return u.page ? (await u.page.avatars()).get(u.avatar_file_id) ?? null : File.findByPk(u.avatar_file_id);
      },
    },
    job: { type: new GraphQLNonNull(JobType), resolve: async (u) => (await profileOf(u)) ?? {} },
    departments: {
      type: list(MembershipType),
      resolve: async (u) =>
        u.page ? (await u.page.departments()).get(u.id) ?? [] :
        DepartmentMember.findAll({
          where: { user_id: u.id },
          include: [Department],
          order: [["is_primary", "DESC"], [Department, "name", "ASC"]],
        }),
    },
    manager: {
      type: UserType,
      description: "The lead of their main department (or the one above, if they lead it)",
      resolve: async (u) => {
        const id = await managerOf(u.id);
        return id ? User.findByPk(id) : null;
      },
    },
    manages_people: {
      ...nnBool,
      description: "Someone reports to them, so they approve time off",
      resolve: async (u) => (await reportsOf(u.id)).length > 0,
    },
    approves_pay_runs: {
      ...nnBool,
      description: "They give pay runs their second approval (payroll settings)",
      resolve: async (u) => (await models.PayrollSetting.findOne())?.second_approver_id === u.id,
    },
    profile: personal(ProfileType, async (u) => (await profileOf(u)) ?? {}),
    emergency_contacts: personal(new GraphQLList(new GraphQLNonNull(EmergencyContactType)), (u) =>
      EmergencyContact.findAll({ where: { user_id: u.id }, order: [["is_primary", "DESC"], ["createdAt", "ASC"]] }),
    ),
    last_login_at: personal(GraphQLString, (u) => u.last_login_at?.toISOString() ?? null),
    createdAt: iso("createdAt"),
  }),
});

const DepartmentType = new GraphQLObjectType({
  name: "Department",
  fields: () => ({
    id: nnId,
    name: nnStr,
    description: str,
    parent_id: { type: GraphQLID },
    parent: { type: DepartmentType, resolve: (d) => (d.parent_id ? Department.findByPk(d.parent_id) : null) },
    lead: {
      type: UserType,
      resolve: async (d) => {
        const m = await DepartmentMember.findOne({ where: { department_id: d.id, is_lead: true }, include: [User] });
        return m?.User ?? null;
      },
    },
    member_count: {
      type: new GraphQLNonNull(GraphQLInt),
      resolve: (d) => DepartmentMember.count({ where: { department_id: d.id } }),
    },
    members: {
      type: list(MembershipType),
      resolve: (d) =>
        DepartmentMember.findAll({
          where: { department_id: d.id },
          include: [{ model: User, where: { status: ["active", "invited"] } }],
          order: [["is_lead", "DESC"], [User, "first_name", "ASC"], [User, "last_name", "ASC"]],
        }),
    },
  }),
});

const PeoplePageType = new GraphQLObjectType({
  name: "PeoplePage",
  fields: () => ({
    total: { type: new GraphQLNonNull(GraphQLInt) },
    items: { type: list(UserType) },
  }),
});

const CelebrationType = new GraphQLObjectType({
  name: "Celebration",
  fields: () => ({
    user: { type: new GraphQLNonNull(UserType) },
    kind: { ...nnStr, description: "birthday or anniversary" },
    date: { ...nnStr, description: "The day it falls on next (YYYY-MM-DD)" },
    years: { type: GraphQLInt, description: "Anniversaries: years at the company" },
  }),
});

module.exports = {
  UserType,
  JobType,
  ProfileType,
  EmergencyContactType,
  MembershipType,
  DepartmentType,
  PeoplePageType,
  CelebrationType,
};
