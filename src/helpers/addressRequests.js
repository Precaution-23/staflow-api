const { models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const RequestError = require("../utils/RequestError");
const { checkAddress, addressSuggestions } = require("./companies");
const { sendQuietly, companyUrl, adminUrl, escapeHtml } = require("./email");

// Changing a company's address (kente.staflow.app). Companies can't change
// it themselves: the owner asks, and the StaFlow team changes it in the
// admin portal (or declines). The old address keeps forwarding, and no
// other company can ever take it (company_old_slugs).

const { Company, User } = models;
const teamEmail = () => process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app";
const host = (slug) => companyUrl(slug).replace(/^https?:\/\//, "");
const fail = (field, message) => new RequestError([{ field, message }]);

// Who can ask: the owner, and whoever manages the company's settings
const mayAsk = (ctx) => ctx.isOwner || ctx.can("company.settings");

/**
 * Asks the StaFlow team for a new address. A new request takes the place
 * of one still waiting. Returns the company.
 */
async function requestChange(ctx, { address, reason }) {
  if (!mayAsk(ctx)) throw new Error("You don't have permission to change the company's address");
  const company = ctx.company;
  const checked = await checkAddress(address, { companyId: company.id });
  if (checked.problem) throw fail("address", checked.problem);
  if (checked.address === company.slug) throw fail("address", "That's already your address");
  const why = `${reason ?? ""}`.trim();
  if (why.length > 300) throw fail("reason", "Use 300 characters or fewer");

  await company.update({
    requested_slug: checked.address,
    slug_requested_at: new Date(),
    slug_request_reason: why || null,
    slug_requested_by: `${ctx.user.fullName()} (${ctx.user.email})`,
    slug_requested_by_user_id: ctx.user.id,
  });
  sendQuietly(company, teamEmail(), "addressRequest", {
    from_name: "StaFlow",
    reply_to: ctx.user.email,
    requester: `${ctx.user.fullName()} (${ctx.user.email})`,
    current: host(company.slug),
    wanted: host(checked.address),
    reason_html: why ? `<p>Their reason: <em>${escapeHtml(why)}</em></p>` : "",
    button: { label: "Open in the admin portal", url: adminUrl(`/companies/${company.id}`) },
  });
  return company;
}

async function cancelRequest(ctx) {
  if (!mayAsk(ctx)) throw new Error("You don't have permission to change the company's address");
  await ctx.company.update(cleared);
  return ctx.company;
}

const cleared = {
  requested_slug: null,
  slug_requested_at: null,
  slug_request_reason: null,
  slug_requested_by: null,
  slug_requested_by_user_id: null,
};

// 👉 The admin portal. Runs as the company, so RLS still applies.
const asCompany = (companyId, fn) => tenancy.runAs({ ...tenancy.current(), companyId: Number(companyId) }, fn);

// Tells whoever asked, and the owner, what the team decided
async function tell(company, requesterId, key, vars) {
  const people = await User.findAll({ where: { status: "active" } });
  const to = new Map();
  for (const u of people) {
    if (u.is_owner || Number(u.id) === Number(requesterId)) to.set(u.email, u);
  }
  for (const [email, u] of to) {
    sendQuietly(company, email, key, {
      from_name: "StaFlow",
      reply_to: teamEmail(),
      first_name: u.first_name,
      ...vars,
    });
  }
}

/**
 * Gives a company a new address now, whether or not it asked. The old one
 * keeps forwarding. A pending request is settled: done if it asked for
 * this one, otherwise replaced by this.
 */
async function setAddress(admin, companyId, { address, note }) {
  return asCompany(companyId, async () => {
    const company = await Company.findByPk(companyId);
    if (!company) throw new Error("Company not found");
    const checked = await checkAddress(address, { companyId: company.id });
    if (checked.problem) throw fail("address", checked.problem);
    if (checked.address === company.slug) throw fail("address", "That's already its address");
    const old = company.slug;
    const requesterId = company.slug_requested_by_user_id;
    await company.update({ slug: checked.address, ...cleared });
    await tell(company, requesterId, "addressChanged", {
      old_address: host(old),
      new_address: host(company.slug),
      note_html: note ? `<p><em>${escapeHtml(note)}</em></p>` : "",
      button: { label: `Open ${host(company.slug)}`, url: companyUrl(company) },
    });
    return company;
  });
}

// Says no to the address a company asked for
async function declineRequest(admin, companyId, { note }) {
  return asCompany(companyId, async () => {
    const company = await Company.findByPk(companyId);
    if (!company) throw new Error("Company not found");
    if (!company.requested_slug) throw new Error("There's no address request to decline");
    const wanted = company.requested_slug;
    const requesterId = company.slug_requested_by_user_id;
    await company.update(cleared);
    await tell(company, requesterId, "addressDeclined", {
      wanted: host(wanted),
      current: host(company.slug),
      note_html: note ? `<p><em>${escapeHtml(note)}</em></p>` : "",
      button: { label: "Company settings", url: companyUrl(company, "/settings/company") },
    });
    return company;
  });
}

// Free addresses to offer a company (the admin portal, the change dialog)
const suggestionsFor = (company) => addressSuggestions(company.name, { country: company.country, companyId: company.id });

module.exports = { requestChange, cancelRequest, setAddress, declineRequest, suggestionsFor, host };
