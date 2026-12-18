const { GraphQLNonNull, GraphQLString, GraphQLInt } = require("graphql");
const { Op } = require("sequelize");
const { models } = require("../../../../database/models");
const { PaginatedJobApplicationType, APPLICATION_FILTERS: FILTERS } = require("../../types/hiring");
const { applicationScope } = require("../../../helpers/hiringAccess");
const { applicationWhere, applicationOrder, SORTS } = require("../../../helpers/jobApplication");

const { JobApplication } = models;


module.exports = {
  type: new GraphQLNonNull(PaginatedJobApplicationType),
  description:
    "Applications HR can review. Interview panel members get their jobs' candidates while shortlisted, interviewing or offered. Newest first unless sorted",
  args: {
    ...FILTERS,
    sort: { type: GraphQLString, description: `${Object.keys(SORTS).join(" | ")}. Defaults to newest` },
    stage: { type: GraphQLString, description: `${JobApplication.STAGES.join(" | ")} | all` },
    offset: { type: GraphQLInt },
    limit: { type: GraphQLInt },
  },
  async resolve(_, args, context) {
    const scope = await applicationScope(context, args.stage);
    // Evaluation scores are HR's, so panel members can't sort by them
    if (!scope.isHR && args.sort === "score") throw new Error("Only HR can sort by evaluation score");
    if (!scope.isHR && args.sort === "best_match") throw new Error("Only HR can sort by AI match");
    const { count: total, rows: applications } = await JobApplication.findAndCountAll({
      where: { [Op.and]: [applicationWhere(args), scope.where] },
      order: applicationOrder(args.sort),
      offset: args.offset,
      limit: args.limit,
    });
    return { total, applications };
  },
};
