const { GraphQLNonNull, GraphQLString, GraphQLID } = require("graphql");
const { UserType } = require("../../types/people");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(UserType),
  description: "HR changes someone's name, role or employee number. Only the fields sent change.",
  args: {
    user_id: { type: new GraphQLNonNull(GraphQLID) },
    first_name: { type: GraphQLString },
    last_name: { type: GraphQLString },
    role: { type: GraphQLString, description: "employee or hr_admin (use transferOwnership for owner)" },
    employee_number: { type: GraphQLString, description: "Empty to clear" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    if (!ctx.isHR) throw new Error("Only HR can change people's records");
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
    if (args.role !== undefined && args.role !== user.role) {
      if (!["employee", "hr_admin"].includes(args.role)) errors.push({ field: "role", message: "Choose Employee or HR admin" });
      else if (user.role === "owner") errors.push({ field: "role", message: "Transfer ownership to change the owner's role" });
      else if (user.id === ctx.user.id) errors.push({ field: "role", message: "You can't change your own role" });
      else values.role = args.role;
    }
    if (args.employee_number !== undefined) {
      const v = `${args.employee_number ?? ""}`.trim().toUpperCase() || null;
      if (v && !/^[A-Z0-9/-]{1,30}$/.test(v)) {
        errors.push({ field: "employee_number", message: "Use up to 30 letters, numbers, - or /" });
      } else if (v && v !== user.employee_number && (await models.User.count({ where: { employee_number: v } }))) {
        errors.push({ field: "employee_number", message: `${v} is already someone else's number` });
      } else values.employee_number = v;
    }
    if (errors.length) throw new RequestError(errors);
    return user.update(values);
  },
};
