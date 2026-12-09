const { autoReminders } = require("../helpers/signing");

// Daily, for one company: reminds people who were asked to sign 3 and 7
// days ago and haven't yet
async function runDaily(companyId, today) {
  return { reminded: await autoReminders(companyId, today) };
}

module.exports = { runDaily };
