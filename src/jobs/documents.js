const moment = require("moment");
const { Op } = require("sequelize");
const { models } = require("../../database/models");
const tenancy = require("../utils/tenancy");
const { sendEmail, escapeHtml, webUrl } = require("../helpers/email");
const d = require("../helpers/documents");

// Documents' daily emails, per company, for one local date (so they can be
// run by hand and tested for any day). jobs/daily.js runs them at 8am.

const { PersonalDocument, Company } = models;
const FMT = "YYYY-MM-DD";
// Reminders go this many days before a document expires
const EXPIRY_BEFORE_DAYS = [30, 7];

const longDate = (date) => moment(date, FMT).format("ddd D MMM YYYY");

/**
 * Personal documents expiring in 30 or 7 days: the person gets an email
 * (unless the category is HR only), and HR (documents.people) one list.
 */
async function remindExpiring(company, today) {
  const dates = EXPIRY_BEFORE_DAYS.map((n) => moment(today, FMT).add(n, "days").format(FMT));
  const docs = await PersonalDocument.findAll({
    where: { expires_on: { [Op.in]: dates } },
    include: [{ association: "user" }, { association: "category" }],
    order: [["expires_on", "ASC"]],
  });
  const active = docs.filter((doc) => doc.user?.status === "active");
  let sent = 0;
  for (const doc of active) {
    if (doc.category?.hr_only) continue;
    const days = moment(doc.expires_on, FMT).diff(moment(today, FMT), "days");
    await sendEmail(company, doc.user.email, "documentExpiring", {
      first_name: doc.user.first_name,
      title: doc.title,
      date: longDate(doc.expires_on),
      when: `in ${days} days`,
      button: { label: "See your documents", url: webUrl("/profile?tab=documents") },
    });
    sent += 1;
  }
  if (active.length) {
    const lines = active.map(
      (doc) =>
        `<li><strong>${escapeHtml(doc.user.fullName())}</strong>: ${escapeHtml(doc.title)}, expires ${escapeHtml(longDate(doc.expires_on))}</li>`,
    );
    for (const u of await d.documentsHr()) {
      await sendEmail(company, u.email, "documentExpiringHr", {
        recipient: u.first_name,
        count: `${active.length} ${active.length === 1 ? "document" : "documents"}`,
        documents_html: `<ul>${lines.join("")}</ul>`,
        button: { label: "See expiring documents", url: webUrl("/documents/people?expiry=expiring") },
      });
      sent += 1;
    }
  }
  return { documents: active.length, emails: sent };
}

async function runDaily(companyId, today) {
  return tenancy.runAs({ companyId }, async () => {
    const company = await Company.findByPk(companyId);
    if (!company) return null;
    return { expiring: await remindExpiring(company, today) };
  });
}

module.exports = { remindExpiring, runDaily };
