"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  class EmergencyContact extends Model {
    static associate({ User }) {
      EmergencyContact.belongsTo(User, { foreignKey: "user_id" });
    }
  }

  EmergencyContact.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(120), allowNull: false },
      relationship: { type: DataTypes.STRING(60), allowNull: false },
      phone: { type: DataTypes.STRING(32), allowNull: false },
      alt_phone: DataTypes.STRING(32),
      email: DataTypes.STRING(254),
      address: DataTypes.TEXT,
      is_primary: { type: DataTypes.BOOLEAN, defaultValue: false },
    },
    { sequelize, modelName: "EmergencyContact", tableName: "emergency_contacts" },
  );

  stampCompany(EmergencyContact);
  return EmergencyContact;
};
