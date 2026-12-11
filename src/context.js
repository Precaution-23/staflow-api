const { models } = require("../database/models");
const tenancy = require("./utils/tenancy");
const { modulesOf } = require("./helpers/plans");

const { User, Company } = models;

// Who's calling. Resolvers that need a signed-in user call context();
// public ones (sign-up, sign-in, a company's sign-in page) don't.
// The token was already read by the server, which set the company for the
// request, so these lookups only see that company's rows.
async function signedIn() {
  const auth = tenancy.current();
  if (!auth?.userId) throw new Error("Please sign in");

  const [user, company] = await Promise.all([User.findByPk(auth.userId), Company.findByPk(auth.companyId)]);
  if (!user || !company || user.status !== "active") throw new Error("Please sign in");
  if (company.status === "suspended") throw new Error("This company's StaFlow account is suspended");

  // The plan's modules, kept for the rest of the request (helpers/plans.js)
  const modules = modulesOf(company);
  auth.modules = modules;
  // Only the plan's modules' permissions
  const permissions = new Set(await user.permissions());
  return {
    user,
    company,
    modules,
    // e.g. ctx.hasModule("hiring")
    hasModule: (key) => key === "people" || modules.has(key),
    isOwner: !!user.is_owner,
    permissions,
    // e.g. ctx.can("people.invite")
    can: (key) => permissions.has(key),
    // Throws "You don't have permission to …" unless they have it
    need(key, doing) {
      if (!permissions.has(key)) throw new Error(`You don't have permission to ${doing}`);
    },
  };
}

module.exports = { signedIn };
