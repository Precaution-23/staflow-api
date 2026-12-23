const { models } = require("../database/models");
const tenancy = require("./utils/tenancy");
const { modulesOf } = require("./helpers/plans");
const subscription = require("./helpers/subscription");

const { User, Company } = models;

// Who's calling. Resolvers that need a signed-in user call context();
// public ones (sign-up, sign-in, a company's sign-in page) don't.
// The token was already read by the server, which set the company for the
// request, so these lookups only see that company's rows.
//
// When the company's subscription has ended (helpers/subscription.js)
// every field refuses with subscription.ENDED, except the few the page
// that says so needs, which call context({ whileEnded: true }).
//
// `request` is kept for the rest of the request. A query asks who's calling
// once and every field shares the answer (request.reads, set by the
// server). A mutation asks each time, because it may have just changed the
// user, their roles or the company.
async function signedIn({ whileEnded = false } = {}, request = {}) {
  const auth = tenancy.current();
  if (!auth?.userId) throw new Error("Please sign in");

  let caller;
  if (request.reads) {
    const key = `${auth.companyId}:${auth.userId}`;
    request.callers ??= new Map();
    if (!request.callers.has(key)) request.callers.set(key, whoIsCalling(auth, request));
    caller = await request.callers.get(key);
  } else caller = await whoIsCalling(auth, request);

  if (!caller.subscription.active && !whileEnded) throw new Error(subscription.ENDED);
  return caller;
}

async function whoIsCalling(auth, request) {
  const [user, company] = await Promise.all([User.findByPk(auth.userId), Company.findByPk(auth.companyId)]);
  if (!user || !company || user.status !== "active") throw new Error("Please sign in");
  if (company.status === "suspended") throw new Error("This company's StaFlow account is suspended");
  request.subscription ??= subscription.forCompany(company);
  const standing = await request.subscription;

  // The plan's modules, kept for the rest of the request (helpers/plans.js)
  const modules = modulesOf(company);
  auth.modules = modules;
  // Only the plan's modules' permissions
  const permissions = new Set(await user.permissions(company));
  return {
    user,
    company,
    subscription: standing,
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
