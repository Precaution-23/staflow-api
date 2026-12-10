"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // Someone read an announcement
  class AnnouncementRead extends Model {}
  AnnouncementRead.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      announcement_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      read_at: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
    },
    { sequelize, modelName: "AnnouncementRead", tableName: "announcement_reads", timestamps: false },
  );
  stampCompany(AnnouncementRead);
  return AnnouncementRead;
};
