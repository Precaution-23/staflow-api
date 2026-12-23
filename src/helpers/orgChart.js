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

/**
 * Everyone's manager at once: Map(user id → manager's user id or null), by
 * the same rules as managerOf. Two queries however many people there are, so
 * use this for lists. People in no department aren't in the map.
 */
async function managersOfAll() {
  const [memberships, departments] = await Promise.all([
    DepartmentMember.findAll({
      attributes: ["user_id", "department_id", "is_lead"],
      order: [["is_primary", "DESC"], ["createdAt", "ASC"]],
      raw: true,
    }),
    Department.findAll({ attributes: ["id", "parent_id"], raw: true }),
  ]);
  const parentOf = new Map(departments.map((d) => [d.id, d.parent_id]));
  const leadOf = new Map();
  const mainOf = new Map();
  for (const m of memberships) {
    if (m.is_lead) leadOf.set(m.department_id, m.user_id);
    if (!mainOf.has(m.user_id)) mainOf.set(m.user_id, m.department_id);
  }
  const managers = new Map();
  for (const [userId, main] of mainOf) {
    const seen = new Set();
    let manager = null;
    for (let d = main; d && !seen.has(d) && !manager; d = parentOf.get(d) ?? null) {
      seen.add(d);
      const lead = leadOf.get(d);
      if (lead && lead !== userId) manager = lead;
    }
    managers.set(userId, manager);
  }
  return managers;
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
  if (!ids.length) return [];
  const managers = await managersOfAll();
  return ids.filter((u) => managers.get(u) === Number(managerId));
}

module.exports = { primaryMembership, managerOf, managersOfAll, isManagerOf, reportsOf };
