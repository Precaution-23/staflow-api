"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A company asking to change plan (kind "request", pending until the
  // StaFlow team decides), or a change the team made (kind "change")
  class PlanRequest extends Model {}
  PlanRequest.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      kind: { type: DataTypes.ENUM("request", "change"), allowNull: false, defaultValue: "request" },
      from_plan: { type: DataTypes.STRING(20), allowNull: false },
      to_plan: { type: DataTypes.STRING(20), allowNull: false },
      status: { type: DataTypes.ENUM("pending", "approved", "declined", "replaced"), allowNull: false, defaultValue: "pending" },
      requested_by_user_id: DataTypes.INTEGER,
      requester_name: DataTypes.STRING(200),
      requester_email: DataTypes.STRING(254),
      admin_id: DataTypes.INTEGER,
      admin_name: DataTypes.STRING(120),
      free_until: DataTypes.DATEONLY,
      note: DataTypes.STRING(1000),
      decided_at: DataTypes.DATE,
    },
    { sequelize, modelName: "PlanRequest", tableName: "plan_requests" },
  );
  stampCompany(PlanRequest);
  return PlanRequest;
};
