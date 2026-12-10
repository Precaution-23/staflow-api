const { GraphQLString, GraphQLID } = require("graphql");
const { models } = require("../../../../database/models");
const { JobVacancyType } = require("../../types/hiring");
const { who } = require("../../../helpers/hiringAccess");

const { JobVacancy } = models;

module.exports = {
  type: JobVacancyType,
  description: "Look up a vacancy by id or by its share-link slug. HR, or a member of its interview panel",
  args: { id: { type: GraphQLID }, slug: { type: GraphQLString } },
  async resolve(_, args, context) {
    const { user, isHR } = await who(context);
    if (!args.id && !args.slug) throw new Error("Provide a vacancy id or slug");
    const vacancy = args.id ? await JobVacancy.findByPk(args.id) : await JobVacancy.findOne({ where: { slug: args.slug } });
    if (!vacancy) throw new Error("Job vacancy not found");
    // Panel members can open the jobs they're on the panel for
    if (!isHR && !vacancy.isPanelMember(user.id)) throw new Error("Only HR can view job vacancies");
    return vacancy;
  },
};
