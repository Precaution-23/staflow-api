const { GraphQLNonNull, GraphQLString, GraphQLBoolean } = require("graphql");
const { withToken } = require("../../../helpers/auth");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Confirms an email address from the link in the sign-up email",
  args: { token: { type: new GraphQLNonNull(GraphQLString) } },
  resolve: (_, { token }) =>
    withToken(token, "verify_email", async (row) => {
      if (!row) throw new Error("This link isn't valid. Sign in to send a new one.");
      const user = await models.User.findByPk(row.user_id);
      if (user?.email_verified_at) return true;
      if (!row.isLive()) throw new Error("This link has expired. Sign in to send a new one.");
      await user.update({ email_verified_at: new Date() });
      await row.update({ used_at: new Date() });
      return true;
    }),
};
