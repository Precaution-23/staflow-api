"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // A browser or installed app where someone turned notifications on
  class PushSubscription extends Model {}
  PushSubscription.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      endpoint: { type: DataTypes.STRING(1000), allowNull: false },
      p256dh: { type: DataTypes.STRING(200), allowNull: false },
      auth: { type: DataTypes.STRING(100), allowNull: false },
    },
    { sequelize, modelName: "PushSubscription", tableName: "push_subscriptions" },
  );
  stampCompany(PushSubscription);
  return PushSubscription;
};
