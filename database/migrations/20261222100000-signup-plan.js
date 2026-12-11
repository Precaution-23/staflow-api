"use strict";

// The plan chosen on the pricing page travels with the sign-up, so the new
// company moves to it when its trial ends.

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("pending_signups", "plan", { type: Sequelize.STRING(20), allowNull: false, defaultValue: "starter" });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn("pending_signups", "plan");
  },
};
