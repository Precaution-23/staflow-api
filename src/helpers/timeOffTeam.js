const { Op } = require("sequelize");
const { models } = require("../../database/models");
const { managerOf } = require("./orgChart");
const { withDescendants } = require("./departments");
const { seesAll } = require("./timeOff");

const { TimeOffRequest, DepartmentMember } = models;

// Who's off, for the calendar, the dashboard and approvers' clash warnings.
// Everyone sees approved leave. The leave type and pending requests are
// shown only to the person, their manager and HR (approve_all or manage);
// everyone else sees just "Off".

// Each person's main department: the primary membership, else their first
async function mainDepartments(userIds) {
  const rows = await DepartmentMember.findAll({
    where: { user_id: userIds },
    include: [{ association: "Department", attributes: ["id", "name"] }],
    order: [["is_primary", "DESC"], ["createdAt", "ASC"]],
  });
  const out = new Map();
  for (const m of rows) if (!out.has(Number(m.user_id))) out.set(Number(m.user_id), m.Department);
  return out;
}

// A function telling whether the viewer sees details for a user id; each
// person's manager is looked up once
function detailsCheck(viewer) {
  const me = Number(viewer.user.id);
  const all = seesAll(viewer);
  const managers = new Map();
  return async (userId) => {
    if (all || Number(userId) === me) return true;
    if (!managers.has(userId)) managers.set(userId, await managerOf(userId));
    return managers.get(userId) === me;
  };
}

/**
 * Leave between two dates (inclusive), by start date: approved for
 * everyone; pending too for those who see details. Each item:
 * { request, user, department, details }.
 */
async function absences(viewer, { start, end, departmentId = null, includePending = true, excludeId = null, userIds = null }) {
  let ids = userIds;
  if (departmentId) {
    const departments = await withDescendants(departmentId);
    const members = await DepartmentMember.findAll({ where: { department_id: departments }, attributes: ["user_id"] });
    const inDepartment = [...new Set(members.map((m) => Number(m.user_id)))];
    ids = ids ? ids.filter((id) => inDepartment.includes(Number(id))) : inDepartment;
  }
  if (ids && !ids.length) return [];

  const requests = await TimeOffRequest.findAll({
    where: {
      status: includePending ? ["approved", "pending"] : ["approved"],
      start_date: { [Op.lte]: end },
      end_date: { [Op.gte]: start },
      ...(ids ? { user_id: ids } : {}),
      ...(excludeId ? { id: { [Op.ne]: excludeId } } : {}),
    },
    include: [
      { association: "type" },
      { association: "user", where: { status: { [Op.ne]: "disabled" } }, required: true },
    ],
    order: [["start_date", "ASC"], ["id", "ASC"]],
  });
  const sees = detailsCheck(viewer);
  const departments = await mainDepartments([...new Set(requests.map((r) => r.user_id))]);
  const out = [];
  for (const r of requests) {
    const details = await sees(r.user_id);
    if (r.status === "pending" && !details) continue;
    out.push({ request: r, user: r.user, department: departments.get(Number(r.user_id)) ?? null, details });
  }
  return out;
}

// Others in the same main department off during a request's dates
async function teamClashes(viewer, request) {
  const department = (await mainDepartments([request.user_id])).get(Number(request.user_id));
  if (!department) return [];
  const members = await DepartmentMember.findAll({ where: { department_id: department.id }, attributes: ["user_id"] });
  const others = members.map((m) => Number(m.user_id)).filter((id) => id !== Number(request.user_id));
  if (!others.length) return [];
  return absences(viewer, {
    start: request.start_date,
    end: request.end_date,
    userIds: others,
    excludeId: request.id,
  });
}

module.exports = { absences, teamClashes, mainDepartments, detailsCheck };
