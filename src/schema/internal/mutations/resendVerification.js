const { GraphQLNonNull, GraphQLBoolean } = require("graphql");
const auth = require("../../../helpers/auth");
const { sendEmail, webUrl } = require("../../../helpers/email");

module.exports = {
  type: new GraphQLNonNull(GraphQLBoolean),
  description: "Sends the signed-in user a new email confirmation link",
  async resolve(_, __, context) {
    const { user, company } = await context();
    if (user.email_verified_at) return true;
    auth.limit(`verify:${user.id}`, { max: 5, minutes: 60 });
    await auth.retireTokens(user.id, ["verify_email"]);
    const token = await auth.issueToken(user, "verify_email");
    await sendEmail(company, user.email, "verifyEmail", {
      first_name: user.first_name,
      button: { label: "Confirm my email", url: webUrl(`/verify-email?token=${token}`) },
    });
    return true;
  },
};
