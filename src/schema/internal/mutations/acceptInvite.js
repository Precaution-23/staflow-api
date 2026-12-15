const { GraphQLNonNull, GraphQLString } = require("graphql");
const { AuthPayloadType } = require("../../types/company");
const auth = require("../../../helpers/auth");
const RequestError = require("../../../utils/RequestError");
const { awaitsSignIn } = require("../../../helpers/invites");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(AuthPayloadType),
  description: "Finishes joining from an invitation: sets a password and signs in",
  args: {
    token: { type: new GraphQLNonNull(GraphQLString) },
    password: { type: new GraphQLNonNull(GraphQLString) },
    first_name: { type: GraphQLString, description: "To correct the name HR entered" },
    last_name: { type: GraphQLString },
  },
  resolve: (_, args, context) =>
    auth.withToken(args.token, "invite", async (row) => {
      if (!row || !row.isLive()) {
        throw new Error("This invitation has expired or was already used. Ask HR to send a new one.");
      }
      const user = await models.User.findByPk(row.user_id);
      if (!user || !awaitsSignIn(user)) throw new Error("This invitation was already used. Sign in instead.");
      const company = await models.Company.findByPk(user.company_id);
      const errors = auth.passwordErrors(args.password, {
        email: user.email,
        names: [args.first_name || user.first_name, args.last_name || user.last_name, company?.name],
      });
      if (errors.length) throw new RequestError(errors);

      const name = (v, fallback) => (`${v ?? ""}`.trim() ? `${v}`.trim().substring(0, 80) : fallback);
      await user.update({
        first_name: name(args.first_name, user.first_name),
        last_name: name(args.last_name, user.last_name),
        password_hash: await auth.hashPassword(args.password),
        status: "active",
        signs_in: true,
        email_verified_at: new Date(),
        last_login_at: new Date(),
      });
      await row.update({ used_at: new Date() });
      return { ...(await auth.startSession(user, { userAgent: context.userAgent })), company };
    }),
};
