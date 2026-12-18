"use strict";
const { Model, Op } = require("sequelize");
const stampCompany = require("../stampCompany");

const EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "internship", "temporary"];
const WORKPLACE_TYPES = ["on_site", "hybrid", "remote"];
const STATUSES = ["draft", "published", "closed"];

const today = () => new Date().toISOString().substring(0, 10);

module.exports = (sequelize, DataTypes) => {
  // A job opening (see the hiring migration)
  class JobVacancy extends Model {
    static associate({ JobApplication, JobVacancyQuestion, Department }) {
      JobVacancy.hasMany(JobApplication, { foreignKey: "job_vacancy_id" });
      JobVacancy.hasMany(JobVacancyQuestion, { as: "questions", foreignKey: "job_vacancy_id" });
      JobVacancy.belongsTo(Department, { foreignKey: "department_id" });
    }

    isPanelMember(userId) {
      return (this.panel_member_ids || []).includes(Number(userId));
    }

    // The public page, on the company's own address
    async shareUrl() {
      const company = await sequelize.models.Company.findByPk(this.company_id);
      return require("../../src/helpers/email").companyUrl(company, `/careers/${this.slug}`);
    }

    async linkedinShareUrl() {
      return `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(await this.shareUrl())}`;
    }

    // Query version of isOpen(): published and not past its closing date
    static openWhere() {
      return { status: "published", [Op.or]: [{ closing_date: null }, { closing_date: { [Op.gte]: today() } }] };
    }

    isOpen() {
      if (this.status !== "published") return false;
      return !this.closing_date || this.closing_date >= today();
    }
  }

  JobVacancy.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      title: { type: DataTypes.STRING(255), allowNull: false },
      slug: { type: DataTypes.STRING(80), allowNull: false },
      department_id: DataTypes.INTEGER,
      hiring_manager_id: DataTypes.INTEGER,
      created_by: DataTypes.INTEGER,
      employment_type: { type: DataTypes.ENUM(...EMPLOYMENT_TYPES), defaultValue: "full_time" },
      workplace_type: { type: DataTypes.ENUM(...WORKPLACE_TYPES), defaultValue: "on_site" },
      location: DataTypes.STRING(255),
      summary: DataTypes.TEXT,
      description: DataTypes.TEXT,
      responsibilities: DataTypes.TEXT,
      benefits: DataTypes.TEXT,
      openings: { type: DataTypes.INTEGER, defaultValue: 1 },
      salary_min: DataTypes.DECIMAL(12, 2),
      salary_max: DataTypes.DECIMAL(12, 2),
      salary_currency: { type: DataTypes.STRING(3), defaultValue: "GHS" },
      show_salary: { type: DataTypes.BOOLEAN, defaultValue: false },
      closing_date: DataTypes.DATEONLY,
      status: { type: DataTypes.ENUM(...STATUSES), defaultValue: "draft" },
      published_at: DataTypes.DATE,
      closed_at: DataTypes.DATE,
      panel_member_ids: { type: DataTypes.ARRAY(DataTypes.INTEGER), defaultValue: [] },
      evaluation_form_id: DataTypes.INTEGER,
      // [{ text, must_have }] for AI screening (helpers/aiScreening.js)
      screening_requirements: { type: DataTypes.JSONB, defaultValue: [] },
      // True when the first check wrote them from the description
      screening_requirements_by_ai: { type: DataTypes.BOOLEAN, defaultValue: false },
    },
    { sequelize, modelName: "JobVacancy", tableName: "job_vacancies" },
  );

  Object.assign(JobVacancy, { EMPLOYMENT_TYPES, WORKPLACE_TYPES, STATUSES });
  stampCompany(JobVacancy);
  return JobVacancy;
};
