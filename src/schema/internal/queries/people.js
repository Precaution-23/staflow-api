const { GraphQLNonNull, GraphQLString, GraphQLInt, GraphQLID } = require("graphql");
const { Op } = require("sequelize");
const { PeoplePageType } = require("../../types/people");
const { withDescendants } = require("../../../helpers/departments");
const { asPage } = require("../../../helpers/peoplePage");
const { seesEveryone } = require("../../../helpers/roles");
const { sequelize, models } = require("../../../../database/models");

const { User, EmployeeProfile, DepartmentMember, UserRole } = models;

module.exports = {
  type: new GraphQLNonNull(PeoplePageType),
  description:
    "The company's people, A to Z. Everyone sees active colleagues; people who manage people also see invited and turned-off accounts.",
  args: {
    search: { type: GraphQLString, description: "Name, email, employee number or job title" },
    department_id: { type: GraphQLID, description: "Includes the departments under it" },
    status: { type: GraphQLString, description: "For people who manage people: active, invited, disabled or no_sign_in (active staff who can't sign in yet); leave out for active and invited" },
    role_id: { type: GraphQLID, description: "People with this role; \"owner\" for the owner, \"none\" for people with no role" },
    limit: { type: GraphQLInt, defaultValue: 50 },
    offset: { type: GraphQLInt, defaultValue: 0 },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    const where = {};
    if (!seesEveryone(ctx)) where.status = "active";
    else if (args.status === "no_sign_in") Object.assign(where, { status: "active", signs_in: false });
    else where.status = args.status ? args.status : ["active", "invited"];


    const search = `${args.search ?? ""}`.trim();
    if (search) {
      const like = { [Op.iLike]: `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%` };
      where[Op.or] = [
        { first_name: like },
        { last_name: like },
        { email: like },
        { employee_number: like },
        { "$profile.job_title$": like },
        sequelize.where(sequelize.fn("concat", sequelize.col("first_name"), " ", sequelize.col("last_name")), like),
      ];
    }
    const only = (ids) => (where[Op.and] = [...(where[Op.and] ?? []), { id: ids }]);
    if (args.role_id === "owner") where.is_owner = true;
    else if (args.role_id === "none") {
      where.is_owner = false;
      only({ [Op.notIn]: sequelize.literal("(SELECT user_id FROM user_roles)") });
    } else if (args.role_id) {
      only((await UserRole.findAll({ where: { role_id: args.role_id }, attributes: ["user_id"] })).map((r) => r.user_id));
    }
    if (args.department_id) {
      const ids = await withDescendants(args.department_id);
      const members = await DepartmentMember.findAll({ where: { department_id: ids }, attributes: ["user_id"] });
      where.id = [...new Set(members.map((m) => m.user_id))];
    }

    const { count, rows } = await User.findAndCountAll({
      where,
      include: [{ model: EmployeeProfile, as: "profile", required: false }],
      order: [["first_name", "ASC"], ["last_name", "ASC"], ["id", "ASC"]],
      limit: Math.min(Math.max(args.limit ?? 50, 1), 200),
      offset: Math.max(args.offset ?? 0, 0),
      subQuery: false,
      distinct: true,
    });
    return { total: count, items: asPage(rows) };
  },
};
