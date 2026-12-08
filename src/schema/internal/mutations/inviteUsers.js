const {
  GraphQLNonNull,
  GraphQLString,
  GraphQLID,
  GraphQLList,
  GraphQLInputObjectType,
} = require("graphql");
const { UserType } = require("../../types/people");
const auth = require("../../../helpers/auth");
const { sendInvite } = require("../../../helpers/invites");
const { assignEmployeeNumber } = require("../../../helpers/companies");
const { settlePrimary } = require("../../../helpers/departments");
const { canHandleRole } = require("../../../helpers/roles");
const RequestError = require("../../../utils/RequestError");
const { sequelize, models } = require("../../../../database/models");

const InviteInput = new GraphQLInputObjectType({
  name: "InviteInput",
  fields: {
    email: { type: new GraphQLNonNull(GraphQLString) },
    first_name: { type: new GraphQLNonNull(GraphQLString) },
    last_name: { type: new GraphQLNonNull(GraphQLString) },
    role_ids: {
      type: new GraphQLList(new GraphQLNonNull(GraphQLID)),
      description: "Optional roles to start with (needs roles.manage, and only roles whose permissions you have). None: an employee.",
    },
    department_id: { type: GraphQLID, description: "Optional: the department they join, which becomes their main one" },
  },
});

const MAX = 50;

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(UserType))),
  description: `Invites people by email (up to ${MAX} at once). Each gets a link to set their password.`,
  args: { invites: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(InviteInput))) } },
  async resolve(_, { invites }, context) {
    const ctx = await context();
    ctx.need("people.invite", "invite people");
    if (!invites.length) throw new RequestError([{ field: "invites", message: "Add at least one person" }]);
    if (invites.length > MAX) throw new RequestError([{ field: "invites", message: `Invite up to ${MAX} people at a time` }]);

    const errors = [];
    const seen = new Set();
    // Row-level security limits this to the company's own departments
    const departmentIds = new Set((await models.Department.findAll({ attributes: ["id"] })).map((d) => `${d.id}`));
    const roles = new Map((await models.Role.findAll()).map((r) => [`${r.id}`, r]));
    for (const [i, invite] of invites.entries()) {
      const at = (field) => `invites.${i}.${field}`;
      const email = `${invite.email}`.trim().toLowerCase();
      if (!auth.isEmail(email)) errors.push({ field: at("email"), message: `${invite.email || "Email"} isn't a valid email` });
      else if (seen.has(email)) errors.push({ field: at("email"), message: `${email} is in the list twice` });
      else if (await auth.findAccount(email)) {
        errors.push({ field: at("email"), message: `${email} already has a StaFlow account` });
      }
      seen.add(email);
      if (!`${invite.first_name}`.trim()) errors.push({ field: at("first_name"), message: "First name is required" });
      if (!`${invite.last_name}`.trim()) errors.push({ field: at("last_name"), message: "Last name is required" });
      for (const id of invite.role_ids ?? []) {
        const role = roles.get(`${id}`);
        if (!role) errors.push({ field: at("role_ids"), message: "Choose a role from the list" });
        else if (!ctx.can("roles.manage")) errors.push({ field: at("role_ids"), message: "You don't have permission to give people roles" });
        else if (!canHandleRole(ctx, role)) errors.push({ field: at("role_ids"), message: `You can't give ${role.name}: it has permissions you don't have` });
      }
      if (invite.department_id && !departmentIds.has(`${invite.department_id}`)) {
        errors.push({ field: at("department_id"), message: "Choose a department from the list" });
      }
    }
    if (errors.length) throw new RequestError(errors);

    const users = await sequelize.transaction(async (transaction) => {
      const created = [];
      for (const invite of invites) {
        const user = await models.User.create(
          {
            email: invite.email,
            first_name: invite.first_name.trim().substring(0, 80),
            last_name: invite.last_name.trim().substring(0, 80),
            status: "invited",
          },
          { transaction },
        );
        await assignEmployeeNumber(user, transaction);
        for (const role_id of new Set((invite.role_ids ?? []).map(Number))) {
          await models.UserRole.create({ user_id: user.id, role_id }, { transaction });
        }
        if (invite.department_id) {
          const department_id = Number(invite.department_id);
          await models.DepartmentMember.create({ department_id, user_id: user.id }, { transaction });
          await settlePrimary(user.id, transaction);
        }
        created.push(user);
      }
      return created;
    });
    for (const user of users) await sendInvite(user, ctx.company, ctx.user);
    return users;
  },
};
