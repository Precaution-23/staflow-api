const { GraphQLNonNull, GraphQLString } = require("graphql");
const { AuthPayloadType } = require("../../types/company");
const auth = require("../../../helpers/auth");
const tenancy = require("../../../utils/tenancy");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(AuthPayloadType),
  description: "Signs in with email and password",
  args: {
    email: { type: new GraphQLNonNull(GraphQLString) },
    password: { type: new GraphQLNonNull(GraphQLString) },
  },
  async resolve(_, { email, password }, context) {
    const key = `signin:${context.ip}:${`${email}`.trim().toLowerCase()}`;
    auth.limit(key, { max: 10, minutes: 15 });
    auth.limit(`signin:${context.ip}`, { max: 100, minutes: 15 });

    const wrong = new Error("That email and password don't match. Try again or reset your password.");
    const account = await auth.findAccount(email);
    if (!account) {
      await auth.checkPassword(password, null);
      throw wrong;
    }

    return tenancy.switchTo({ companyId: account.company_id }, async () => {
      const user = await models.User.scope("withPassword").findByPk(account.user_id);
      const ok = await auth.checkPassword(password, user?.password_hash);
      if (!ok) {
        if (user?.status === "invited") {
          throw new Error("You haven't set a password yet. Open the invitation email to finish joining.");
        }
        throw wrong;
      }
      if (user.status === "disabled") throw new Error("Your account has been turned off. Please contact your HR team.");
      const company = await models.Company.findByPk(account.company_id);
      if (company.status === "suspended") throw new Error("This company's StaFlow account is suspended.");

      auth.clearLimit(key);
      await user.update({ last_login_at: new Date() });
      return { ...(await auth.startSession(user, { userAgent: context.userAgent })), company };
    });
  },
};
