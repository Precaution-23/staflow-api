"use strict";
const { Model } = require("sequelize");

module.exports = (sequelize, DataTypes) => {
  // PAYE bands or SSNIT rates in force from a date; shared by every company
  // and kept by the StaFlow team (src/helpers/payroll.js)
  class TaxTable extends Model {}
  TaxTable.init(
    {
      kind: { type: DataTypes.ENUM("paye", "ssnit"), allowNull: false },
      effective_from: { type: DataTypes.DATEONLY, allowNull: false },
      data: { type: DataTypes.JSONB, allowNull: false },
      note: DataTypes.STRING(500),
      admin_name: DataTypes.STRING(120),
    },
    { sequelize, modelName: "TaxTable", tableName: "tax_tables" },
  );
  return TaxTable;
};
