"use strict";
const { Model } = require("sequelize");

module.exports = (sequelize, DataTypes) => {
  // How companies pay StaFlow (one row, id 1): src/helpers/paymentDetails.js
  class PaymentDetails extends Model {}
  const str = (n) => DataTypes.STRING(n);
  PaymentDetails.init(
    {
      id: { type: DataTypes.INTEGER, primaryKey: true },
      bank_name: str(120),
      bank_account_name: str(160),
      bank_account_number: str(40),
      bank_branch: str(120),
      bank_swift: str(20),
      momo_network: str(40),
      momo_number: str(20),
      momo_name: str(160),
      billing_email: str(254),
      billing_phone: str(30),
      note: str(500),
      updated_by_name: str(120),
    },
    { sequelize, modelName: "PaymentDetails", tableName: "payment_details" },
  );
  return PaymentDetails;
};
