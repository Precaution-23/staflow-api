const { GraphQLNonNull } = require("graphql");
const { CompanyType } = require("../../types/company");

module.exports = {
  type: new GraphQLNonNull(CompanyType),
  description: "Marks the first-run setup as done, so it isn't shown again",
  async resolve(_, __, context) {
    const ctx = await context();
    if (!ctx.isHR) throw new Error("Only HR can finish setup");
    if (ctx.company.setup_completed_at) return ctx.company;
    return ctx.company.update({ setup_completed_at: new Date() });
  },
};
