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
  {
    key: "timeoff.settings",
    area: "Time off",
    title: "Time off settings",
    description: "Leave types, the working week, public holidays, the leave year and approval steps",
  },
  {
    key: "timeoff.approve_all",
    area: "Time off",
    title: "Approve anyone's time off",
    description: "Decide any request, pass it to another approver, and see everyone's leave types. Gets HR's time off emails",
  },
  {
    key: "timeoff.manage",
    area: "Time off",
    title: "Manage time off",
    description: "See everyone's requests and balances, record time off for people, add or remove days, and cancel leave",
  },
  {
    key: "attendance.settings",
    area: "Attendance",
    title: "Attendance settings",
    description: "Work hours, lateness grace, offices and office networks, and whether people can clock in away",
  },
  {
    key: "attendance.manage",
    area: "Attendance",
    title: "Everyone's attendance",
    description: "See everyone's clock-ins, the Today board and the register, and decide anyone's corrections. Gets HR's attendance emails",
  },
  {
    key: "documents.manage",
    area: "Documents",
    title: "Manage company documents",
    description: "Upload, share and delete company documents and folders; see who has confirmed reading them and remind people",
  },
  {
    key: "documents.people",
    area: "Documents",
    title: "Everyone's personal documents",
    description: "See, add and delete anyone's personal documents, HR-only ones included, and manage the categories",
  },
  {
    key: "signing.send",
    area: "Documents",
    title: "Send documents for signing",
    description: "Send PDFs to people to fill in and sign, keep templates, and follow, remind, reassign and cancel every one sent",
  },
  {
    key: "hiring.manage",
    area: "Hiring",
    title: "Manage hiring",
    description:
      "Job openings, the careers page, candidates, interviews, evaluation forms and offers. Interview panel members see their jobs' candidates without this",
  },
  {
    key: "onboarding.manage",
    area: "Onboarding",
    title: "Manage onboarding",
    description: "Start onboarding for new hires, change and follow everyone's checklists, and keep the checklist templates",
  },
  {
    key: "offboarding.manage",
    area: "Offboarding",
    title: "Manage offboarding",
    description: "Start offboarding for people leaving, follow their checklists, turn off their accounts after their last day, and keep the offboarding checklists",
  },
  {
    key: "performance.manage",
    area: "Performance",
    title: "Manage performance",
    description: "See and change everyone's performance agreements and improvement plans, reopen reviews, see the summary, and keep the rating scale, deadlines and company values",
  },
  {
    key: "pay.manage",
    area: "Pay and benefits",
    title: "Manage pay and benefits",
    description: "See and record everyone's pay, keep the extra pay fields and the benefits catalogue, and enrol people in benefits",
  },
  {
    key: "payroll.manage",
    area: "Payroll",
    title: "Run payroll",
    description: "Say who's on payroll and how they're paid, keep the allowances and deductions, see everyone's payroll details and use the pay calculator",
  },
  {
    key: "announcements.manage",
    area: "Announcements",
    title: "Post announcements",
    description: "Write, publish, pin and delete announcements, and see who has read them",
  },
  {
    key: "reports.view",
    area: "Reports",
    title: "See reports",
    description: "See and download company reports: people, headcount, joiners and leavers, and time off. The pay and performance reports also need those permissions",
  },
  {
    key: "surveys.manage",
    area: "Surveys",
    title: "Run surveys",
    description: "Write, open and close surveys, and see their results (never who gave an anonymous answer)",
  },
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
