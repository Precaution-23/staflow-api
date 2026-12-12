"use strict";
const { Model } = require("sequelize");

module.exports = (sequelize, DataTypes) => {
  // Someone asking for a demo on the public site (src/helpers/demos.js)
  class DemoRequest extends Model {}
  DemoRequest.init(
    {
      name: { type: DataTypes.STRING(120), allowNull: false },
      email: { type: DataTypes.STRING(254), allowNull: false },
      phone: DataTypes.STRING(40),
      company_name: { type: DataTypes.STRING(200), allowNull: false },
      team_size: { type: DataTypes.STRING(20), allowNull: false },
      preferred_time: DataTypes.STRING(200),
      message: DataTypes.STRING(2000),
      status: { type: DataTypes.ENUM("new", "contacted", "booked", "closed"), allowNull: false, defaultValue: "new" },
      admin_note: DataTypes.STRING(1000),
      admin_name: DataTypes.STRING(120),
    },
    { sequelize, modelName: "DemoRequest", tableName: "demo_requests" },
  );
  return DemoRequest;
};
