// 👉 Everything a role can allow. Roles store these keys; the owner and the
// HR admin role have them all, so a permission added here reaches every
// company's HR admins at once. Each later feature adds its own.
//
// Everyone, with no role at all, can already: see their own profile and
// change their personal details, see active colleagues in the directory,
// see departments and the dashboard.
const PERMISSIONS = [
  { key: "people.invite", area: "People", title: "Invite people", description: "Invite people, resend and cancel invitations" },
  { key: "people.edit", area: "People", title: "Edit people's records", description: "Names, job details and employee numbers" },
  {
    key: "people.private",
    area: "People",
    title: "Private details",
    description: "See and change anyone's personal details, emergency contacts and photo",
  },
  { key: "people.status", area: "People", title: "Turn accounts on or off", description: "Stop someone signing in, or let them back in" },
  { key: "departments.manage", area: "Departments", title: "Manage departments", description: "Create, rename and delete departments; members and leads" },
  {
    key: "company.settings",
    area: "Company",
    title: "Company settings",
    description: "Company details, region, emails, employee numbers and the setup wizard",
  },
  { key: "company.branding", area: "Company", title: "Branding", description: "Colours, logo, icon and the sign-in page" },
  { key: "roles.manage", area: "Access", title: "Manage roles", description: "Create and change roles, and give people roles" },
];

const KEYS = PERMISSIONS.map((p) => p.key);

// Any of these lets someone see invited and turned-off people, since
// they work on them
const PEOPLE_ADMIN = ["people.invite", "people.edit", "people.private", "people.status", "roles.manage"];

// The built-in role every company has
const HR_ADMIN = { key: "hr_admin", name: "HR admin", description: "Everything except what only the owner can do" };

// A role's permissions: the HR admin role always has every one
const permissionsOf = (role) => (role.key === HR_ADMIN.key ? KEYS : (role.permissions ?? []).filter((k) => KEYS.includes(k)));

module.exports = { PERMISSIONS, KEYS, PEOPLE_ADMIN, HR_ADMIN, permissionsOf };
