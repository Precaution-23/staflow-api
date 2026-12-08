const { GraphQLNonNull, GraphQLString } = require("graphql");
const { AuthPayloadType } = require("../../types/company");
const auth = require("../../../helpers/auth");
const { sendQuietly } = require("../../../helpers/email");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(AuthPayloadType),
  description: "Sets a new password from a reset link, signs out everywhere else and signs in here",
  args: {
    token: { type: new GraphQLNonNull(GraphQLString) },
    password: { type: new GraphQLNonNull(GraphQLString) },
  },
  resolve: (_, { token, password }, context) =>
    auth.withToken(token, "reset_password", async (row) => {
      if (!row || !row.isLive()) throw new Error("This reset link has expired or was already used. Ask for a new one.");
      const user = await models.User.findByPk(row.user_id);
      if (!user || user.status !== "active") throw new Error("This account can't be signed in to");
      const company = await models.Company.findByPk(user.company_id);
      const errors = auth.passwordErrors(password, { email: user.email, names: [user.first_name, user.last_name, company?.name] });
      if (errors.length) throw new RequestError(errors);

      await user.update({ password_hash: await auth.hashPassword(password) });
      await auth.retireTokens(user.id, ["reset_password", "refresh"]);
      sendQuietly(company, user.email, "passwordChanged", { first_name: user.first_name });
      return { ...(await auth.startSession(user, { userAgent: context.userAgent })), company };
    }),
};
