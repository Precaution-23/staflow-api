const { sequelize, models } = require("../../database/models");

const { Role, UserRole, DepartmentMember, Department, File, EmployeeProfile } = models;

// A list of people shows each one's roles, departments, job and photo. Looked
// up one person at a time that's a query each per person; asPage() puts the list on
// every person in it, so the first who needs their roles loads everyone's
// at once. Nothing is loaded until a field asks for it.

const once = (load) => {
  let promise = null;
  return () => (promise ??= load());
};

const groupBy = (rows, key, value = (r) => r) => {
  const map = new Map();
  for (const r of rows) map.set(r[key], [...(map.get(r[key]) ?? []), value(r)]);
  return map;
};

function asPage(users) {
  const ids = users.map((u) => u.id);
  const page = {
    // user id → roles, the HR admin role first, then A to Z (as User.loadRoles)
    roles: once(async () => {
      const holders = await UserRole.findAll({ where: { user_id: ids }, attributes: ["user_id", "role_id"] });
      const roles = await Role.findAll({
        where: { id: [...new Set(holders.map((h) => h.role_id))] },
        order: [[sequelize.literal("key IS NULL"), "ASC"], ["name", "ASC"]],
      });
      const place = new Map(roles.map((r, i) => [r.id, i]));
      const held = holders.filter((h) => place.has(h.role_id)).sort((a, b) => place.get(a.role_id) - place.get(b.role_id));
      return groupBy(held, "user_id", (h) => roles[place.get(h.role_id)]);
    }),
    // user id → memberships, the main department first, then A to Z
    departments: once(async () =>
      groupBy(
        await DepartmentMember.findAll({
          where: { user_id: ids },
          include: [Department],
          order: [["is_primary", "DESC"], [Department, "name", "ASC"]],
        }),
        "user_id",
      ),
    ),
    // user id → profile (their job)
    profiles: once(async () => new Map((await EmployeeProfile.findAll({ where: { user_id: ids } })).map((p) => [p.user_id, p]))),
    // file id → photo
    avatars: once(async () => {
      const files = await File.findAll({ where: { id: users.map((u) => u.avatar_file_id).filter(Boolean) } });
      return new Map(files.map((f) => [f.id, f]));
    }),
  };
  for (const u of users) u.page = page;
  return users;
}

module.exports = { asPage };
