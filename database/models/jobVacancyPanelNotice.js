"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  class JobVacancyPanelNotice extends Model {}
  JobVacancyPanelNotice.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      job_vacancy_id: { type: DataTypes.INTEGER, allowNull: false },
      session_date: { type: DataTypes.DATEONLY, allowNull: false },
      start_time: { type: DataTypes.STRING(5), allowNull: false },
      end_time: { type: DataTypes.STRING(5), allowNull: false },
      location: DataTypes.STRING(255),
      note: DataTypes.TEXT,
      channels: { type: DataTypes.ARRAY(DataTypes.STRING(16)), allowNull: false },
      recipient_ids: { type: DataTypes.ARRAY(DataTypes.INTEGER), defaultValue: [] },
      job_application_ids: { type: DataTypes.ARRAY(DataTypes.INTEGER), defaultValue: [] },
      sent_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "JobVacancyPanelNotice", tableName: "job_vacancy_panel_notices" },
  );
  stampCompany(JobVacancyPanelNotice);
  return JobVacancyPanelNotice;
};
