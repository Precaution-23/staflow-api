const { GraphQLNonNull, GraphQLString, GraphQLID } = require("graphql");
const { UserType } = require("../../types/people");
const RequestError = require("../../../utils/RequestError");
const auth = require("../../../helpers/auth");
const { sendInvite, awaitsSignIn } = require("../../../helpers/invites");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(UserType),
  description:
    "Changes someone's name, employee number or, while they can't sign in yet, their email (people.edit). Only the fields sent change. Roles: setUserRoles.",
  args: {
    user_id: { type: new GraphQLNonNull(GraphQLID) },
    first_name: { type: GraphQLString },
    last_name: { type: GraphQLString },
    employee_number: { type: GraphQLString, description: "Empty to clear" },
    email: {
      type: GraphQLString,
      description: "Only for someone invited or added without a sign-in; empty to clear (not for invitations). Changing an invitation's email sends it to the new address.",
    },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("people.edit", "change people's records");
    const user = await models.User.findByPk(args.user_id);
    if (!user) throw new Error("Person not found");

    const values = {};
    const errors = [];
    for (const f of ["first_name", "last_name"]) {
      if (args[f] === undefined) continue;
      const v = `${args[f] ?? ""}`.trim();
      if (!v) errors.push({ field: f, message: `${f === "first_name" ? "First" : "Last"} name is required` });
      else if (v.length > 80) errors.push({ field: f, message: "Use 80 characters or fewer" });
      else values[f] = v;
    }
    if (args.employee_number !== undefined) {
      const v = `${args.employee_number ?? ""}`.trim().toUpperCase() || null;
      if (v && !/^[A-Z0-9/-]{1,30}$/.test(v)) {
        errors.push({ field: "employee_number", message: "Use up to 30 letters, numbers, - or /" });
      } else if (v && v !== user.employee_number && (await models.User.count({ where: { employee_number: v } }))) {
        errors.push({ field: "employee_number", message: `${v} is already someone else's number` });
      } else values.employee_number = v;
    }
    let resend = false;
    if (args.email !== undefined) {
      const v = `${args.email ?? ""}`.trim().toLowerCase() || null;
      if (!awaitsSignIn(user)) {
        errors.push({ field: "email", message: `${user.first_name} signs in with this email: only they can change it` });
      } else if (!v && user.status === "invited") {
        errors.push({ field: "email", message: "An invitation needs an email" });
      } else if (v && !auth.isEmail(v)) {
        errors.push({ field: "email", message: "Enter a valid email address" });
      } else if (v && v !== user.email && (await auth.findAccount(v))) {
        errors.push({ field: "email", message: `${v} already has a StaFlow account` });
      } else if (v !== user.email) {
        values.email = v;
        // The old link went to the old address
        await auth.retireTokens(user.id, ["invite"]);
        resend = user.status === "invited";
      }
    }
    if (errors.length) throw new RequestError(errors);
    await user.update(values);
    if (resend) await sendInvite(user, ctx.company, ctx.user);
    return user;
  },
};
