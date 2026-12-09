"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A box on a signing request's page, and what was entered in it
  class SigningField extends Model {
    static associate({ SigningRequest }) {
      SigningField.belongsTo(SigningRequest, { as: "request", foreignKey: "request_id" });
    }
  }

  SigningField.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      request_id: { type: DataTypes.INTEGER, allowNull: false },
      role_key: { type: DataTypes.STRING(40), allowNull: false },
      type: { type: DataTypes.STRING(20), allowNull: false },
      label: DataTypes.STRING(200),
      required: { type: DataTypes.BOOLEAN, defaultValue: true },
      page: { type: DataTypes.INTEGER, allowNull: false },
      x: { type: DataTypes.FLOAT, allowNull: false },
      y: { type: DataTypes.FLOAT, allowNull: false },
      width: { type: DataTypes.FLOAT, allowNull: false },
      height: { type: DataTypes.FLOAT, allowNull: false },
      position: { type: DataTypes.INTEGER, defaultValue: 0 },
      value: DataTypes.TEXT,
      signature_method: DataTypes.STRING(10),
      filled_at: DataTypes.DATE,
    },
    { sequelize, modelName: "SigningField", tableName: "signing_fields" },
  );

  stampCompany(SigningField);
  return SigningField;
};
