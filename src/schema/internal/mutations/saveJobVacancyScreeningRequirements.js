const { GraphQLNonNull, GraphQLID, GraphQLList } = require("graphql");
const { models } = require("../../../../database/models");
const T = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");
const { cleanRequirements } = require("../../../helpers/aiScreening");

module.exports = {
  type: new GraphQLNonNull(T.JobVacancyType),
  description: "Sets what AI screening checks this job's CVs for, in order. An empty list lets the next check write them from the job description. HR only",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    requirements: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(T.ScreeningRequirementInput))) },
  },
  async resolve(_, args, context) {
    await needHR(context, "change screening requirements");
    const vacancy = await models.JobVacancy.findByPk(args.id);
    if (!vacancy) throw new Error("Job opening not found");
    return vacancy.update({ screening_requirements: cleanRequirements(args.requirements), screening_requirements_by_ai: false });
  },
};
