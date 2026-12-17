const { GraphQLNonNull, GraphQLString } = require("graphql");
const { AuthPayloadType } = require("../../types/company");
const auth = require("../../../helpers/auth");

module.exports = {
  type: new GraphQLNonNull(AuthPayloadType),
  description: "Swaps a one-time code from handOffSession for a session at the company's address. Each code works once",
  args: { code: { type: new GraphQLNonNull(GraphQLString) } },
  resolve(_, { code }, context) {
    auth.limit(`handoff:${context.ip}`, { max: 30, minutes: 15 });
    return auth.redeemHandOff(code, { userAgent: context.userAgent });
  },
};
