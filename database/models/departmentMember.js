"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Someone in a department. is_lead: they manage it. is_primary: their main one.
  class DepartmentMember extends Model {
    static associate({ Department, User }) {
      DepartmentMember.belongsTo(Department, { foreignKey: "department_id" });
      DepartmentMember.belongsTo(User, { foreignKey: "user_id" });
    }
  }

  DepartmentMember.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      department_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      is_lead: { type: DataTypes.BOOLEAN, defaultValue: false },
      is_primary: { type: DataTypes.BOOLEAN, defaultValue: false },
    },
    { sequelize, modelName: "DepartmentMember", tableName: "department_members" },
  );

  stampCompany(DepartmentMember);
  return DepartmentMember;
};
