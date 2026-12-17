const { GraphQLNonNull, GraphQLString } = require("graphql");
const auth = require("../../../helpers/auth");
const { companyUrl } = require("../../../helpers/email");

module.exports = {
  type: new GraphQLNonNull(GraphQLString),
  description:
    "Moves this sign-in to the company's own address: ends the session the refresh token belongs to and returns the address's link with a one-time code (good for two minutes). Used after signing in at staflow.app, and when the company's address has changed",
  args: {
    refresh_token: { type: new GraphQLNonNull(GraphQLString) },
    to: { type: GraphQLString, description: "The page to open there, e.g. /time-off" },
  },
  async resolve(_, { refresh_token: refreshToken, to }, context) {
    const ctx = await context();
    const code = await auth.handOff(ctx.user, refreshToken);
    const page = typeof to === "string" && /^\/(?!\/)/.test(to) ? `?to=${encodeURIComponent(to)}` : "";
    // After the #, so the code never reaches a server log
    return companyUrl(ctx.company, `/handoff${page}#${code}`);
  },
};
