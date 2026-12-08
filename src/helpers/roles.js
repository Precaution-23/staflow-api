const { sequelize, models } = require("../../database/models");
const { KEYS, PEOPLE_ADMIN, HR_ADMIN, permissionsOf } = require("./permissions");

const { Role, UserRole } = models;

// Sees invited and turned-off people too (they work on them)
const seesEveryone = (ctx) => PEOPLE_ADMIN.some((k) => ctx.can(k));

// 👉 No giving away what you don't have: someone managing roles can only
// put permissions they hold into a role, and only give or take away roles
// whose permissions they hold. The owner holds everything.
const missingFrom = (ctx, keys) => keys.filter((k) => !ctx.can(k));
const canHandleRole = (ctx, role) => missingFrom(ctx, permissionsOf(role)).length === 0;

// The company's built-in HR admin role, made with the company
const createHrAdminRole = (companyId, transaction) =>
  Role.create({ company_id: companyId, key: HR_ADMIN.key, name: HR_ADMIN.name, description: HR_ADMIN.description }, { transaction });

async function giveRole(userId, roleId, transaction) {
  await UserRole.findOrCreate({ where: { user_id: userId, role_id: roleId }, defaults: { user_id: userId, role_id: roleId }, transaction });
}

/**
 * Checks a role's name, description and permissions (only those present).
 * Returns { values, errors }. `role` is the one being changed, if any.
 */
async function checkRole(ctx, input, role = null) {
  const values = {};
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });

  if (input.name !== undefined) {
    const name = `${input.name ?? ""}`.trim().replace(/\s+/g, " ");
    if (!name) fail("name", "Give the role a name");
    else if (name.length > 60) fail("name", "Use 60 characters or fewer");
    else if (/^(owner|employee)$/i.test(name)) fail("name", `"${name}" is already used by StaFlow. Pick another name.`);
    else {
      const same = await Role.findOne({ where: sequelize.where(sequelize.fn("lower", sequelize.col("name")), name.toLowerCase()) });
      if (same && same.id !== role?.id) fail("name", "There's already a role with that name");
      else values.name = name;
    }
  }
  if (input.description !== undefined) {
    const d = `${input.description ?? ""}`.trim();
    if (d.length > 300) fail("description", "Use 300 characters or fewer");
    else values.description = d || null;
  }
  if (input.permissions !== undefined) {
    const keys = [...new Set(input.permissions ?? [])];
    const unknown = keys.filter((k) => !KEYS.includes(k));
    const notYours = missingFrom(ctx, keys);
    if (unknown.length) fail("permissions", `Unknown permission: ${unknown.join(", ")}`);
    else if (notYours.length) fail("permissions", "You can only include permissions you have yourself");
    else values.permissions = KEYS.filter((k) => keys.includes(k));
  }
  return { values, errors };
}

module.exports = { seesEveryone, canHandleRole, missingFrom, createHrAdminRole, giveRole, checkRole };
