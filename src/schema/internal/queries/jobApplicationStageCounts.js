const { GraphQLNonNull } = require("graphql");
const { Op } = require("sequelize");
const { models } = require("../../../../database/models");
const { JobApplicationStageCountsType, APPLICATION_FILTERS: FILTERS } = require("../../types/hiring");
const { applicationScope } = require("../../../helpers/hiringAccess");
const { applicationWhere } = require("../../../helpers/jobApplication");

const { JobApplication } = models;

module.exports = {
  type: new GraphQLNonNull(JobApplicationStageCountsType),
  description: "Applications per stage, every stage included. Takes the same filters as jobApplications, minus stage",
  args: FILTERS,
  async resolve(_, args, context) {
    // Panel members only count the candidates they can see
    const scope = await applicationScope(context);
    const rows = await JobApplication.count({
      where: { [Op.and]: [applicationWhere(args), scope.where] },
      group: ["stage"],
    });
    const counts = Object.fromEntries(rows.map((r) => [r.stage, Number(r.count)]));
    const stages = JobApplication.STAGES.map((stage) => ({ stage, count: counts[stage] || 0 }));
    return { total: stages.reduce((sum, s) => sum + s.count, 0), stages };
  },
};
