"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A problem, feature request, question or billing matter sent to the
  // StaFlow team from the help button (src/helpers/support.js)
  class SupportRequest extends Model {}
  SupportRequest.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      number: { type: DataTypes.INTEGER, allowNull: false },
      user_id: DataTypes.INTEGER,
      requester_name: { type: DataTypes.STRING(200), allowNull: false },
      requester_email: { type: DataTypes.STRING(254), allowNull: false },
      kind: { type: DataTypes.ENUM("problem", "feature", "question", "billing"), allowNull: false },
      impact: DataTypes.ENUM("blocking", "slow", "minor"),
      subject: { type: DataTypes.STRING(150), allowNull: false },
      details: { type: DataTypes.TEXT, allowNull: false },
      page: DataTypes.STRING(500),
      device: DataTypes.STRING(300),
      file_ids: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
      status: { type: DataTypes.ENUM("new", "in_progress", "waiting", "done", "wont_do"), allowNull: false, defaultValue: "new" },
      status_changed_at: DataTypes.DATE,
      admin_note: DataTypes.STRING(1000),
      admin_name: DataTypes.STRING(120),
    },
    { sequelize, modelName: "SupportRequest", tableName: "support_requests" },
  );
  stampCompany(SupportRequest);
  return SupportRequest;
};
