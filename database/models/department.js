"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  class Department extends Model {
    static associate({ DepartmentMember }) {
      Department.belongsTo(Department, { as: "parent", foreignKey: "parent_id" });
      Department.hasMany(Department, { as: "children", foreignKey: "parent_id" });
      Department.hasMany(DepartmentMember, { as: "members", foreignKey: "department_id" });
    }
  }

  Department.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(120), allowNull: false },
      description: DataTypes.STRING(500),
      parent_id: DataTypes.INTEGER,
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
    },
    { sequelize, modelName: "Department", tableName: "departments" },
  );

  stampCompany(Department);
  return Department;
};
