"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A file attached to a performance review or an improvement plan
  // check-in (src/helpers/performanceAttachments.js)
  class PerformanceAttachment extends Model {}
  PerformanceAttachment.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      file_id: { type: DataTypes.INTEGER, allowNull: false },
      agreement_id: DataTypes.INTEGER,
      stage: DataTypes.STRING(10),
      side: DataTypes.STRING(10),
      objective_id: DataTypes.INTEGER,
      plan_id: DataTypes.INTEGER,
      plan_review_id: DataTypes.INTEGER,
      uploaded_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "PerformanceAttachment", tableName: "performance_attachments" },
  );
  stampCompany(PerformanceAttachment);
  return PerformanceAttachment;
};
