const tenancy = require("../utils/tenancy");
const { models } = require("../../database/models");
const team = require("../helpers/attendanceTeam");

// Attendance's daily job, per company: closes clock-ins nobody clocked out
// of before today, then emails managers and HR about the last working day
// (helpers/attendanceTeam.js closeForgotten and morningDigest)
async function runDaily(companyId, today) {
  return tenancy.runAs({ companyId }, async () => {
    const company = await models.Company.findByPk(companyId);
    if (!company) return null;
    const closed = await team.closeForgotten(company, today);
    return { closed, digest: await team.morningDigest(company, today) };
  });
}

module.exports = { runDaily };
