const { GraphQLNonNull, GraphQLID } = require("graphql");
const { CompanyDocumentType } = require("../../types/documents");
const { findVisible } = require("../../../helpers/documents");

module.exports = {
  type: new GraphQLNonNull(CompanyDocumentType),
  description: "One company document you can see",
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    return findVisible(await context(), id);
  },
};
