const { GraphQLNonNull, GraphQLString } = require("graphql");
const { AuthPayloadType } = require("../../types/company");
const auth = require("../../../helpers/auth");
const { sendQuietly } = require("../../../helpers/email");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(AuthPayloadType),
  description: "Changes the signed-in user's password; signs out everywhere else",
  args: {
    current_password: { type: new GraphQLNonNull(GraphQLString) },
    new_password: { type: new GraphQLNonNull(GraphQLString) },
  },
  async resolve(_, args, context) {
    const { user, company } = await context();
    auth.limit(`password:${user.id}`, { max: 10, minutes: 15 });
    const withHash = await models.User.scope("withPassword").findByPk(user.id);
    if (!(await auth.checkPassword(args.current_password, withHash.password_hash))) {
      throw new RequestError([{ field: "current_password", message: "That isn't your current password" }]);
    }
    if (args.new_password === args.current_password) {
      throw new RequestError([{ field: "new_password", message: "Choose a password you're not using now" }]);
    }
    const errors = auth.passwordErrors(args.new_password, {
      email: user.email,
      names: [user.first_name, user.last_name, company?.name],
      field: "new_password",
    });
    if (errors.length) throw new RequestError(errors);

    await withHash.update({ password_hash: await auth.hashPassword(args.new_password) });
    await auth.retireTokens(user.id, ["refresh", "reset_password"]);
    sendQuietly(company, user.email, "passwordChanged", { first_name: user.first_name });
    return { ...(await auth.startSession(user, { userAgent: context.userAgent })), company };
  },
};
