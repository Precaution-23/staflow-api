const { InvitationType } = require("../../types/company");
const { GraphQLNonNull, GraphQLString } = require("graphql");
const { withToken } = require("../../../helpers/auth");
const { awaitsSignIn } = require("../../../helpers/invites");
const { models } = require("../../../../database/models");

module.exports = {
  type: InvitationType,
  description: "An invitation from its link, for the join page; null if the link is wrong",
  args: { token: { type: new GraphQLNonNull(GraphQLString) } },
  resolve: (_, { token }) =>
    withToken(token, "invite", async (row) => {
      if (!row) return null;
      const user = await models.User.findByPk(row.user_id);
      if (!user) return null;
      const [company, inviter] = await Promise.all([
        models.Company.findByPk(row.company_id),
        row.created_by ? models.User.findByPk(row.created_by) : null,
      ]);
      return {
        email: user.email,
        first_name: user.first_name,
        last_name: user.last_name,
        inviter_name: inviter?.fullName() ?? null,
        expired: !row.isLive() || !awaitsSignIn(user),
        company,
      };
    }),
};
