"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A pay item someone gets, with their amount (or percent of basic)
  class UserPayItem extends Model {
    static associate({ PayItem }) {
      UserPayItem.belongsTo(PayItem, { foreignKey: "pay_item_id" });
    }
  }
  UserPayItem.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      pay_item_id: { type: DataTypes.INTEGER, allowNull: false },
      amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      note: DataTypes.STRING(500),
    },
    { sequelize, modelName: "UserPayItem", tableName: "user_pay_items" },
  );
  stampCompany(UserPayItem);
  return UserPayItem;
};
