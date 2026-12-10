"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  class JobApplicationOffer extends Model {}
  JobApplicationOffer.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      job_application_id: { type: DataTypes.INTEGER, allowNull: false },
      salary_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
      salary_currency: { type: DataTypes.STRING(3), defaultValue: "GHS" },
      start_date: { type: DataTypes.DATEONLY, allowNull: false },
      message: DataTypes.TEXT,
      letter_file_id: DataTypes.INTEGER,
      status: { type: DataTypes.STRING(16), defaultValue: "draft" },
      sent_at: DataTypes.DATE,
      responded_at: DataTypes.DATE,
      created_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "JobApplicationOffer", tableName: "job_application_offers" },
  );
  JobApplicationOffer.OPEN_STATUSES = ["draft", "sent"];
  stampCompany(JobApplicationOffer);
  return JobApplicationOffer;
};
