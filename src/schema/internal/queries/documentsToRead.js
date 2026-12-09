const { GraphQLNonNull, GraphQLList } = require("graphql");
const { CompanyDocumentType } = require("../../types/documents");
const { waitingToBeRead } = require("../../../helpers/documents");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(CompanyDocumentType))),
  description: "Must-read documents shared with you that you haven't confirmed yet",
  async resolve(_, __, context) {
    return waitingToBeRead(await context());
  },
};
