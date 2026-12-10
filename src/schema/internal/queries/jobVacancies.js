const { GraphQLNonNull, GraphQLString, GraphQLID, GraphQLBoolean, GraphQLInt } = require("graphql");
const { Op } = require("sequelize");
const { models } = require("../../../../database/models");
const { PaginatedJobVacancyType } = require("../../types/hiring");
const { who } = require("../../../helpers/hiringAccess");

const { JobVacancy } = models;

module.exports = {
  type: new GraphQLNonNull(PaginatedJobVacancyType),
  description:
    "HR sees vacancies in every status; everyone else sees published ones only. With panel: true, only the vacancies the signed-in user is on the interview panel for, in any status",
  args: {
    status: { type: GraphQLString, description: "draft | published | closed | all (HR only)" },
    unit_id: { type: GraphQLID, description: "Department" },
    panel: { type: GraphQLBoolean, description: "Only vacancies I'm on the interview panel for (any status)" },
    employment_type: { type: GraphQLString },
    search: { type: GraphQLString, description: "Matches title or location" },
    offset: { type: GraphQLInt },
    limit: { type: GraphQLInt },
  },
  async resolve(_, args, context) {
    const { user, isHR } = await who(context);
    let where = {};
    if (args.panel) {
      where = { panel_member_ids: { [Op.contains]: [Number(user.id)] } };
      if (args.status && args.status !== "all") where.status = args.status;
    } else if (!isHR) {
      where.status = "published";
    } else if (args.status && args.status !== "all") {
      where.status = args.status;
    }
    if (args.unit_id) where.department_id = args.unit_id;
    if (args.employment_type && args.employment_type !== "all") where.employment_type = args.employment_type;
    if (args.search && args.search.trim()) {
      const term = `%${args.search.trim()}%`;
      where[Op.or] = [{ title: { [Op.iLike]: term } }, { location: { [Op.iLike]: term } }];
    }
    const { count: total, rows: vacancies } = await JobVacancy.findAndCountAll({
      where,
      order: [["createdAt", "desc"]],
      offset: args.offset,
      limit: args.limit,
    });
    return { total, vacancies };
  },
};
