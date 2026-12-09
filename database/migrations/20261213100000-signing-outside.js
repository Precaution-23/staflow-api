"use strict";

// Document signing for people outside the company (no StaFlow account).
// They get a private link by email and confirm a one-time code sent to the
// same address before the document opens.
//
// signing_signers:
// - outside: true for these signers (user_id stays empty)
// - link_version: part of the link. Raised when the part goes to someone
//   else, so the old person's link stops working.
// - link_expires_at: links work for 30 days after the last email (a reminder
//   renews it), and for 30 days after completion, to download the signed
//   copy
// - code_hash, code_sent_at, code_expires_at, code_attempts: the latest
//   one-time code (10 minutes, 5 tries)
// - verified_at: when they first confirmed a code, for the signing record
module.exports = {
  async up(queryInterface, Sequelize) {
    const add = (column, spec) => queryInterface.addColumn("signing_signers", column, spec);
    await add("outside", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });
    await add("link_version", { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 });
    await add("link_expires_at", { type: Sequelize.DATE });
    await add("code_hash", { type: Sequelize.STRING(64) });
    await add("code_sent_at", { type: Sequelize.DATE });
    await add("code_expires_at", { type: Sequelize.DATE });
    await add("code_attempts", { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 });
    await add("verified_at", { type: Sequelize.DATE });
  },

  async down(queryInterface) {
    for (const c of ["outside", "link_version", "link_expires_at", "code_hash", "code_sent_at", "code_expires_at", "code_attempts", "verified_at"]) {
      await queryInterface.removeColumn("signing_signers", c);
    }
  },
};
