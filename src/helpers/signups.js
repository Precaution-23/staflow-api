const { models } = require("../../database/models");
const auth = require("./auth");
const { createCompany, freeSlug, checkAddress, addressSuggestions } = require("./companies");
const { brandColors, DEFAULT_COLOR } = require("./brand");
const { sendEmail, sendQuietly, webUrl, companyUrl, signInUrl } = require("./email");
const tenancy = require("../utils/tenancy");
const RequestError = require("../utils/RequestError");

// Signing up without revealing who has an account:
//   1. requestSignUp checks the form and always answers the same way
//      ("check your inbox"). Behind the scenes a new email gets a link to
//      finish; an email that has an account gets "you already have one".
//   2. finishSignUp (from the link) creates the company and signs in.
// Every request takes the same time either way: the password is always
// hashed, and the lookup and email happen after the answer is sent.

// A new company has every module (Complete) for this long, then its plan
const TRIAL_DAYS = 30;
const LINK_HOURS = 24;
const { PendingSignup } = models;

// StaFlow's own emails (no company yet): the button in the colour they chose
const asStaFlow = (color) => ({ name: "StaFlow", brand_color: color || DEFAULT_COLOR });

// Work that mustn't slow the answer down or reveal anything when it fails
let background = Promise.resolve();
const later = (fn) => {
  background = background.then(fn).catch((e) => console.error("Sign-up email failed", e.message));
  return background;
};

function checkSignUp(args) {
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
  if (args.first_name.trim().length > 80) errors.push({ field: "first_name", message: "Use 80 characters or fewer" });
  if (args.last_name.trim().length > 80) errors.push({ field: "last_name", message: "Use 80 characters or fewer" });
  if (!auth.isEmail(args.email)) errors.push({ field: "email", message: "Enter a valid email address" });
  errors.push(...auth.passwordErrors(args.password, { email: args.email, names: [args.first_name, args.last_name, name] }));
  const colors = brandColors(args.brand_color || DEFAULT_COLOR);
  if (!colors) errors.push({ field: "brand_color", message: "Choose a colour" });
  if (args.plan && !require("./plans").PLAN_KEYS.includes(args.plan)) errors.push({ field: "plan", message: "Choose a plan" });
  if (errors.length) throw new RequestError(errors);
  return colors;
}

async function requestSignUp(args, { ip } = {}) {
  auth.limit(`signup:${ip}`, { max: 10, minutes: 60 });
  const colors = checkSignUp(args);
  const email = args.email.trim().toLowerCase();
  const passwordHash = await auth.hashPassword(args.password);

  later(async () => {
    // At most 5 emails an hour to one address, so the form can't be used to
    // flood someone's inbox. Over that, nothing is sent (and nothing said).
    try {
      auth.limit(`signup-email:${email}`, { max: 5, minutes: 60 });
    } catch {
      return;
    }

    const account = await auth.findAccount(email);
    if (account) {
      await tenancy.switchTo({ companyId: account.company_id }, async () => {
        const [user, company] = await Promise.all([
          models.User.findByPk(account.user_id),
          models.Company.findByPk(account.company_id),
        ]);
        if (!user || !company) return;
        const invited = user.status === "invited";
        await sendEmail(company, email, invited ? "accountInvited" : "accountExists", {
          first_name: user.first_name,
          reset_url: companyUrl(company, `/forgot-password?email=${encodeURIComponent(email)}`),
          button: invited ? null : { label: `Sign in to ${company.name}`, url: companyUrl(company, `/login?email=${encodeURIComponent(email)}`) },
        });
      });
      return;
    }

    // Only the newest link works
    await PendingSignup.update({ used_at: new Date() }, { where: { email, used_at: null } });
    const token = require("crypto").randomBytes(32).toString("base64url");
    await PendingSignup.create({
      email,
      token_hash: auth.hashToken(token),
      company_name: args.company_name.trim(),
      first_name: args.first_name.trim(),
      last_name: args.last_name.trim(),
      password_hash: passwordHash,
      brand_color: colors.color,
      brand_color_dark: colors.dark,
      plan: args.plan || "starter",
      expires_at: new Date(Date.now() + LINK_HOURS * 3600e3),
    });
    await sendEmail(asStaFlow(colors.color), email, "finishSignUp", {
      first_name: args.first_name.trim(),
      new_company: args.company_name.trim(),
      from_name: "StaFlow",
      sent_by: "Sent by StaFlow.",
      button: { label: `Finish creating ${args.company_name.trim()}`, url: webUrl(`/finish-signup?token=${token}`) },
    });
  });
  return true;
}

// The address the link's company will get: the first of its name's own
// (kente, kente-labs, kente-labs-ghana) that's free. When they're all
// taken, address is null and the company picks from the suggestions.
async function signUpAddress(token) {
  const row = await PendingSignup.findOne({ where: { token_hash: auth.hashToken(token) } });
  if (!row || !row.isLive()) return null;
  const address = await freeSlug(row.company_name);
  return {
    company_name: row.company_name,
    address,
    suggestions: address ? [] : await addressSuggestions(row.company_name, { country: "GH" }),
  };
}

// From the email link: creates the company and its owner, and signs in.
// address: the one picked when the name's own are taken
async function finishSignUp(token, { userAgent, address } = {}) {
  const row = await PendingSignup.findOne({ where: { token_hash: auth.hashToken(token) } });
  if (!row || !row.isLive()) {
    throw new Error("This link has expired or was already used. Sign up again to get a new one.");
  }
  // Checked before the link is used up, so a taken address can be fixed
  let slug = null;
  if (address) {
    const checked = await checkAddress(address);
    if (checked.problem) throw new RequestError([{ field: "address", message: checked.problem }]);
    slug = checked.address;
  } else {
    slug = await freeSlug(row.company_name);
    if (!slug) throw new RequestError([{ field: "address", message: "Choose an address for your company" }]);
  }
  // Only one click creates the company
  const [claimed] = await PendingSignup.update({ used_at: new Date() }, { where: { id: row.id, used_at: null } });
  if (!claimed) throw new Error("This link has expired or was already used. Sign up again to get a new one.");
  // Only the inbox's owner can see this, so it's safe to say
  if (await auth.findAccount(row.email)) throw new Error("There's already a StaFlow account with this email. Sign in instead.");

  const created = createCompany(
    {
      name: row.company_name,
      slug,
      brand_color: row.brand_color,
      brand_color_dark: row.brand_color_dark,
      plan: row.plan,
      trial_ends_at: new Date(Date.now() + TRIAL_DAYS * 24 * 3600e3),
    },
    {
      email: row.email,
      first_name: row.first_name,
      last_name: row.last_name,
      password_hash: row.password_hash,
      status: "active",
      // Clicking the link proved the email is theirs
      email_verified_at: new Date(),
      last_login_at: new Date(),
    },
  );
  // Another company took the address a moment ago: the link works again
  const { company, owner } = await created.catch(async (e) => {
    await PendingSignup.update({ used_at: null }, { where: { id: row.id } });
    if (e.name === "SequelizeUniqueConstraintError" && e.fields && "slug" in e.fields) {
      throw new RequestError([{ field: "address", message: "Another company has just taken that address. Choose another." }]);
    }
    throw e;
  });
  return tenancy.switchTo({ companyId: company.id, userId: owner.id }, async () => {
    // Shows the owner their company's sign-in page, the link to bookmark
    sendQuietly(company, owner.email, "welcome", {
      first_name: owner.first_name,
      trial_ends: company.trial_ends_at.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }),
      signin_url: signInUrl(company),
      button: { label: `Go to ${company.name}`, url: signInUrl(company) },
      from_name: "StaFlow",
      sent_by: "Sent by StaFlow.",
    });
    return { ...(await auth.startSession(owner, { userAgent })), company };
  });
}

// Links nobody clicked, and used ones, after a week
const cleanupPendingSignups = () =>
  PendingSignup.destroy({ where: { expires_at: { [require("sequelize").Op.lt]: new Date(Date.now() - 7 * 24 * 3600e3) } } });

// Tests wait for the background work to finish
const settled = () => background;

module.exports = { requestSignUp, signUpAddress, finishSignUp, cleanupPendingSignups, settled, LINK_HOURS };
