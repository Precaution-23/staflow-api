const tenancy = require("../src/utils/tenancy");

// New rows of a tenant table take the current company when none is given
module.exports = function stampCompany(model) {
  model.addHook("beforeValidate", (row) => {
    if (row.company_id == null) row.company_id = tenancy.companyId();
  });
};
