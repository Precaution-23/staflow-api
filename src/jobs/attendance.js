const tenancy = require("../utils/tenancy");
const { models } = require("../../database/models");
const team = require("../helpers/attendanceTeam");

// Attendance's daily job, per company: closes clock-ins nobody clocked out
// of before today (helpers/attendanceTeam.js closeForgotten)
async function runDaily(companyId, today) {
  return tenancy.runAs({ companyId }, async () => {
    const company = await models.Company.findByPk(companyId);
    if (!company) return null;
    return { closed: await team.closeForgotten(company, today) };
  });
}

module.exports = { runDaily };
