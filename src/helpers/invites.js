const auth = require("./auth");
const { sendQuietly, webUrl, signInUrl } = require("./email");

// Sends someone their invitation, replacing any earlier link. Runs as the
// company.
async function sendInvite(user, company, inviter) {
  await auth.retireTokens(user.id, ["invite"]);
  const token = await auth.issueToken(user, "invite", { createdBy: inviter.id });
  const welcome = company.welcome_message
    ? `<blockquote style="margin:16px 0;padding:12px 16px;border-left:4px solid ${company.brand_color};background:#fafafa;">${require("./email")
        .escapeHtml(company.welcome_message)
        .replace(/\r?\n/g, "<br />")}</blockquote>`
    : "";
  sendQuietly(company, user.email, "invite", {
    first_name: user.first_name,
    inviter: inviter.fullName(),
    welcome_html: welcome,
    signin_url: signInUrl(company),
    button: { label: `Join ${company.name}`, url: webUrl(`/invite/${token}`) },
  });
  return token;
}

module.exports = { sendInvite };
