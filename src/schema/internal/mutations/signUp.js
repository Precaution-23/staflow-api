const { GraphQLNonNull, GraphQLString } = require("graphql");
const { AuthPayloadType } = require("../../types/company");
const { createCompany } = require("../../../helpers/companies");
const { brandColors, DEFAULT_COLOR } = require("../../../helpers/brand");
const auth = require("../../../helpers/auth");
const { sendQuietly, webUrl } = require("../../../helpers/email");
const tenancy = require("../../../utils/tenancy");
const RequestError = require("../../../utils/RequestError");

const TRIAL_DAYS = 14;

module.exports = {
  type: new GraphQLNonNull(AuthPayloadType),
  description: "Creates a company and its owner, and signs the owner in. Sends an email to confirm their address.",
  args: {
    company_name: { type: new GraphQLNonNull(GraphQLString) },
    first_name: { type: new GraphQLNonNull(GraphQLString) },
    last_name: { type: new GraphQLNonNull(GraphQLString) },
    email: { type: new GraphQLNonNull(GraphQLString) },
    password: { type: new GraphQLNonNull(GraphQLString) },
    brand_color: { type: GraphQLString, description: "#RRGGBB; darkened if white text isn't readable on it" },
  },
  async resolve(_, args, context) {
    auth.limit(`signup:${context.ip}`, { max: 10, minutes: 60 });
    auth.requireFields(args, {
      company_name: "Company name",
      first_name: "First name",
      last_name: "Last name",
      email: "Email",
      password: "Password",
    });

    const errors = [];
    const name = args.company_name.trim();
    if (name.length > 120) errors.push({ field: "company_name", message: "Use 120 characters or fewer" });
    if (!auth.isEmail(args.email)) errors.push({ field: "email", message: "Enter a valid email address" });
    errors.push(...auth.passwordErrors(args.password, { email: args.email }));
    const colors = brandColors(args.brand_color || DEFAULT_COLOR);
    if (!colors) errors.push({ field: "brand_color", message: "Choose a colour" });
    if (!errors.length && (await auth.findAccount(args.email))) {
      errors.push({ field: "email", message: "There's already a StaFlow account with this email. Sign in instead." });
    }
    if (errors.length) throw new RequestError(errors);

    const { company, owner } = await createCompany(
      {
        name,
        brand_color: colors.color,
        brand_color_dark: colors.dark,
        trial_ends_at: new Date(Date.now() + TRIAL_DAYS * 24 * 3600e3),
      },
      {
        email: args.email,
        first_name: args.first_name.trim().substring(0, 80),
        last_name: args.last_name.trim().substring(0, 80),
        password_hash: await auth.hashPassword(args.password),
        status: "active",
        last_login_at: new Date(),
      },
    );

    return tenancy.switchTo({ companyId: company.id, userId: owner.id }, async () => {
      const token = await auth.issueToken(owner, "verify_email");
      sendQuietly(company, owner.email, "verifyEmail", {
        first_name: owner.first_name,
        button: { label: "Confirm my email", url: webUrl(`/verify-email?token=${token}`) },
      });
      const session = await auth.startSession(owner, { userAgent: context.userAgent });
      return { ...session, company };
    });
  },
};
