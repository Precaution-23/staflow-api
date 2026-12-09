"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A public holiday. A repeating one applies every year from its date's year.
  class PublicHoliday extends Model {}

  PublicHoliday.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      date: { type: DataTypes.DATEONLY, allowNull: false },
      name: { type: DataTypes.STRING(100), allowNull: false },
      recurring: { type: DataTypes.BOOLEAN, defaultValue: true },
    },
    { sequelize, modelName: "PublicHoliday", tableName: "public_holidays" },
  );

  stampCompany(PublicHoliday);
  return PublicHoliday;
};
