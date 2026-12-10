const { GraphQLNonNull, GraphQLList, GraphQLBoolean } = require("graphql");
const { models } = require("../../../../database/models");
const { EvaluationFormType } = require("../../types/hiring");
const { needHR } = require("../../../helpers/hiringAccess");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(EvaluationFormType))),
  description: "Interview evaluation forms, the default first. HR only",
  args: { include_archived: { type: GraphQLBoolean, description: "Also list archived forms" } },
  async resolve(_, args, context) {
    await needHR(context, "view evaluation forms");
    return models.EvaluationForm.findAll({
      where: args.include_archived ? {} : { archived_at: null },
      order: [["is_default", "desc"], ["name", "asc"]],
    });
  },
};
