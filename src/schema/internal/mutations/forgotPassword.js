const { GraphQLNonNull, GraphQLString, GraphQLBoolean } = require("graphql");
const auth = require("../../../helpers/auth");
const tenancy = require("../../../utils/tenancy");
const { sendQuietly, webUrl } = require("../../../helpers/email");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description:
    "Emails a password reset link if there's an active account for this email. Always returns true, so it doesn't reveal who has an account.",
  args: { email: { type: new GraphQLNonNull(GraphQLString) } },
  async resolve(_, { email }, context) {
    auth.limit(`forgot:${context.ip}`, { max: 20, minutes: 60 });
    const account = await auth.findAccount(email);
    if (!account) return true;
    try {
      auth.limit(`forgot:${account.user_id}`, { max: 5, minutes: 60 });
    } catch {
      return true;
    }

    await tenancy.runAs({ companyId: account.company_id }, async () => {
      const user = await models.User.findByPk(account.user_id);
      if (user?.status !== "active") return;
      const company = await models.Company.findByPk(account.company_id);
      await auth.retireTokens(user.id, ["reset_password"]);
      const token = await auth.issueToken(user, "reset_password");
      sendQuietly(company, user.email, "resetPassword", {
        first_name: user.first_name,
        button: { label: "Choose a new password", url: webUrl(`/reset-password?token=${token}`) },
      });
    });
    return true;
  },
};
