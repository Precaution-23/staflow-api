"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // An interview evaluation form: weighted criteria (see the hiring migration)
  class EvaluationForm extends Model {
    static associate({ EvaluationFormCriterion }) {
      EvaluationForm.hasMany(EvaluationFormCriterion, { as: "criteria", foreignKey: "evaluation_form_id" });
    }

    static findDefault() {
      return EvaluationForm.findOne({ where: { is_default: true } });
    }

    orderedCriteria() {
      return sequelize.models.EvaluationFormCriterion.findAll({
        where: { evaluation_form_id: this.id },
        order: [["position", "ASC"], ["id", "ASC"]],
      });
    }
  }

  EvaluationForm.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING(120), allowNull: false },
      description: DataTypes.TEXT,
      is_default: { type: DataTypes.BOOLEAN, defaultValue: false },
      archived_at: DataTypes.DATE,
      created_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "EvaluationForm", tableName: "evaluation_forms" },
  );
  stampCompany(EvaluationForm);
  return EvaluationForm;
};
