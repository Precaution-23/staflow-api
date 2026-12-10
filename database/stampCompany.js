const tenancy = require("../src/utils/tenancy");

// New rows of a tenant table take the current company when none is given
module.exports = function stampCompany(model) {
  const stamp = (row) => {
    if (row.company_id == null) row.company_id = tenancy.companyId();
  };
  model.addHook("beforeValidate", stamp);
  // bulkCreate skips validation hooks unless asked, so stamp those rows too
  model.addHook("beforeBulkCreate", (rows) => rows.forEach(stamp));
};
