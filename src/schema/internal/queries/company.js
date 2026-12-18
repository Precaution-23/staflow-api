const { GraphQLNonNull } = require("graphql");
const { CompanyType } = require("../../types/company");

module.exports = {
  type: new GraphQLNonNull(CompanyType),
  description: "The signed-in user's company",
  async resolve(_, __, context) {
    const { company } = await context({ whileEnded: true });
    return company;
  },
};
