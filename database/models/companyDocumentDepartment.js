"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A department a company document is shared with
  class CompanyDocumentDepartment extends Model {}

  CompanyDocumentDepartment.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      document_id: { type: DataTypes.INTEGER, allowNull: false },
      department_id: { type: DataTypes.INTEGER, allowNull: false },
    },
    { sequelize, modelName: "CompanyDocumentDepartment", tableName: "company_document_departments" },
  );

  stampCompany(CompanyDocumentDepartment);
  return CompanyDocumentDepartment;
};
