const { GraphQLNonNull, GraphQLString, GraphQLInt, GraphQLID } = require("graphql");
const { Op } = require("sequelize");
const { PeoplePageType } = require("../../types/people");
const { withDescendants } = require("../../../helpers/departments");
const { sequelize, models } = require("../../../../database/models");

const { User, EmployeeProfile, DepartmentMember } = models;

module.exports = {
  type: new GraphQLNonNull(PeoplePageType),
  description:
    "The company's people, A to Z. Everyone sees active colleagues; HR also sees invited and turned-off accounts.",
  args: {
    search: { type: GraphQLString, description: "Name, email, employee number or job title" },
    department_id: { type: GraphQLID, description: "Includes the departments under it" },
    status: { type: GraphQLString, description: "HR only: active, invited or disabled; leave out for active and invited" },
    role: { type: GraphQLString, description: "owner, hr_admin or employee" },
    limit: { type: GraphQLInt, defaultValue: 50 },
    offset: { type: GraphQLInt, defaultValue: 0 },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    const where = {};
    if (!ctx.isHR) where.status = "active";
    else where.status = args.status ? args.status : ["active", "invited"];
    if (args.role) where.role = args.role;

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
    return { total: count, items: rows };
  },
};
