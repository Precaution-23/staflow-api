"use strict";

// New companies get the dots-and-waves sign-in background. Companies that
// exist keep the one they have.
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`ALTER TABLE companies ALTER COLUMN login_background SET DEFAULT 'dots_waves'`);
  },
  async down(queryInterface) {
    await queryInterface.sequelize.query(`ALTER TABLE companies ALTER COLUMN login_background SET DEFAULT 'waves'`);
  },
};
