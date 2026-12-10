const { GraphQLNonNull } = require("graphql");
const { EvaluationOptionsType } = require("../../types/hiring");
const { SCALE } = require("../../../helpers/evaluation");

module.exports = {
  type: new GraphQLNonNull(EvaluationOptionsType),
  description: "The 1–5 scale every evaluation form uses",
  async resolve(_, __, context) {
    await context();
    return { scale: SCALE };
  },
};
