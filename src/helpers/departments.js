const { Op, fn, col, where } = require("sequelize");
const { models } = require("../../database/models");

const { Department, DepartmentMember } = models;

// The ids of a department and every department under it
async function withDescendants(departmentId) {
  const all = await Department.findAll({ attributes: ["id", "parent_id"] });
  const ids = new Set([Number(departmentId)]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const d of all) {
      if (d.parent_id && ids.has(d.parent_id) && !ids.has(d.id)) {
        ids.add(d.id);
        grew = true;
      }
    }
  }
  return [...ids];
}

// Makes sure someone with departments has exactly one main one: keeps the
// current main one, else picks their earliest
async function settlePrimary(userId, transaction) {
  const rows = await DepartmentMember.findAll({
    where: { user_id: userId },
    order: [["createdAt", "ASC"], ["id", "ASC"]],
    transaction,
  });
  if (!rows.length || rows.some((r) => r.is_primary)) return;
  await rows[0].update({ is_primary: true }, { transaction });
}


/**
 * Checks a department's fields (only those present) and returns
 * { values, errors }. `current` is the department being changed, if any.
 */
async function checkDepartment(input, current = null) {
  const values = {};
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });

  if (input.name !== undefined || !current) {
    const name = `${input.name ?? ""}`.trim();
    if (!name) fail("name", "Department name is required");
    else if (name.length > 120) fail("name", "Use 120 characters or fewer");
    else values.name = name;
  }
  if (input.description !== undefined) {
    const d = `${input.description ?? ""}`.trim() || null;
    if (d && d.length > 500) fail("description", "Use 500 characters or fewer");
    else values.description = d;
  }
  if (input.parent_id !== undefined) {
    const parentId = input.parent_id ? Number(input.parent_id) : null;
    if (parentId) {
      const parent = await Department.findByPk(parentId);
      if (!parent) fail("parent_id", "That department doesn't exist");
      else if (current && (await withDescendants(current.id)).includes(parentId)) {
        fail("parent_id", "A department can't go under itself or one of its own sub-departments");
      }
    }
    values.parent_id = parentId;
  }

  const name = values.name ?? current?.name;
  const parentId = values.parent_id !== undefined ? values.parent_id : current?.parent_id ?? null;
  if (name && !errors.length) {
    const clash = await Department.findOne({
      where: {
        parent_id: parentId,
        [Op.and]: [where(fn("lower", col("name")), name.toLowerCase())],
        ...(current ? { id: { [Op.ne]: current.id } } : {}),
      },
    });
    if (clash) fail("name", `There's already a ${clash.name} ${parentId ? "there" : "at the top level"}`);
  }
  return { values, errors };
}

module.exports = { withDescendants, settlePrimary, checkDepartment };
