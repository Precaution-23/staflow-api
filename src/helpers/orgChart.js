const { models } = require("../../database/models");

const { Department, DepartmentMember } = models;

// Who manages whom, from departments and their leads. Ported from yep-api's
// helpers/orgChart.js, which asked Yemnet; here the departments are ours.

// A person's main department membership: the primary one, else their first
async function primaryMembership(userId) {
  const rows = await DepartmentMember.findAll({
    where: { user_id: userId },
    order: [["is_primary", "DESC"], ["createdAt", "ASC"]],
  });
  return rows[0] ?? null;
}

/**
 * A person's manager's user id: the lead of their main department. If they
 * lead it themselves, the lead of the department above it, and so on up.
 * Null when there's nobody (no department, or no lead above them).
 */
async function managerOf(userId) {
  const id = Number(userId);
  const membership = await primaryMembership(id);
  if (!membership) return null;

  const seen = new Set();
  let departmentId = membership.department_id;
  while (departmentId && !seen.has(departmentId)) {
    seen.add(departmentId);
    const lead = await DepartmentMember.findOne({ where: { department_id: departmentId, is_lead: true } });
    if (lead && lead.user_id !== id) return lead.user_id;
    const department = await Department.findByPk(departmentId, { attributes: ["parent_id"] });
    departmentId = department?.parent_id ?? null;
  }
  return null;
}

// True when managerId manages userId
async function isManagerOf(managerId, userId) {
  const manager = await managerOf(userId);
  return manager !== null && manager === Number(managerId);
}

// The ids of everyone whose manager is this person
async function reportsOf(managerId) {
  const led = await DepartmentMember.findAll({ where: { user_id: managerId, is_lead: true } });
  if (!led.length) return [];
  const candidates = await DepartmentMember.findAll({
    where: { department_id: led.map((m) => m.department_id) },
    attributes: ["user_id"],
  });
  // Also the leads of departments directly under theirs
  const children = await Department.findAll({ where: { parent_id: led.map((m) => m.department_id) }, attributes: ["id"] });
  const childLeads = children.length
    ? await DepartmentMember.findAll({ where: { department_id: children.map((c) => c.id), is_lead: true }, attributes: ["user_id"] })
    : [];
  const ids = [...new Set([...candidates, ...childLeads].map((m) => m.user_id))].filter((u) => u !== Number(managerId));
  const checks = await Promise.all(ids.map(async (u) => ((await managerOf(u)) === Number(managerId) ? u : null)));
  return checks.filter(Boolean);
}

module.exports = { primaryMembership, managerOf, isManagerOf, reportsOf };
