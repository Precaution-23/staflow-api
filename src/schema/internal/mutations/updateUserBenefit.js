const g = require("graphql");
const T = require("../../types/pay");
const pay = require("../../../helpers/pay");
const { models } = require("../../../../database/models");

module.exports = {
  type: new g.GraphQLNonNull(T.UserBenefitType),
  description: "Changes someone's enrolment. Needs pay.manage.",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, input: { type: new g.GraphQLNonNull(T.UserBenefitInput) } },
  async resolve(_, { id, input }, context) {
    const ctx = await context();
    ctx.need("pay.manage", "change enrolments");
    const ub = await models.UserBenefit.findByPk(id);
    if (!ub) throw new Error("This enrolment doesn't exist");
    const changes = pay.cleanEnrolment(input);
    const start = changes.coverage_start !== undefined ? changes.coverage_start : ub.coverage_start;
    const end = changes.coverage_end !== undefined ? changes.coverage_end : ub.coverage_end;
    if (start && end && end < start) throw new (require("../../../utils/RequestError"))([{ field: "coverage_end", message: "Coverage must end after it starts" }]);
    return ub.update(changes);
  },
};
