const moment = require("moment");
const { Op } = require("sequelize");
const { models } = require("../../database/models");
const RequestError = require("../utils/RequestError");
const { withSubDepartments } = require("./documents");
const { managersOfAll } = require("./orgChart");
const pay = require("./pay");
const performance = require("./performance");

const {
  User,
  EmployeeProfile,
  Department,
  DepartmentMember,
  Onboarding,
  TimeOffRequest,
  TimeOffType,
  Compensation,
  UserBenefit,
  PerformanceAgreement,
  PerformanceSetting,
  JobVacancy,
  JobApplication,
  JobApplicationStageHistory,
} = models;

// Reports (reports.view): ready-made tables HR can filter by dates and a
// department, see as charts and a summary, and download as CSV or PDF on
// the web. The pay, performance and hiring reports also need pay.manage /
// performance.manage / hiring.manage.
//
// Each report returns { key, title, description, columns: [{ key, label,
// type }], rows: [{ column key: value }], summary: [{ label, value }],
// charts: [chart] }. Column types: text | number | date | money.
//
// A chart: { title, kind, labels, series: [{ name, data }], format }.
// kind: line (change over time) | bar (months or another ordered scale,
// up to 3 series side by side) | hbar (one bar per category, one series,
// read across: departments, leave types, reasons). format: number |
// decimal | percent | money, for the axis and tooltips. Charts with
// nothing to draw are left out.

const REPORTS = [
  { key: "people", title: "People directory", icon: "tabler-users", description: "Everyone with their job, department, manager and start date", needs: [] },
  { key: "headcount", title: "Headcount", icon: "tabler-chart-line", description: "How many people by department and employment type, and month by month", needs: [] },
  { key: "joiners_leavers", title: "Joiners and leavers", icon: "tabler-arrows-exchange", description: "Who joined and who left between two dates, and why they left", needs: [] },
  { key: "time_off", title: "Time off taken", icon: "tabler-beach", description: "Approved days off per person and leave type between two dates", needs: [] },
  {
    key: "attendance",
    title: "Attendance",
    icon: "tabler-clock-check",
    description: "Each person's days present, late, left early, absent and on leave, and hours worked, between two dates",
    needs: ["attendance.manage"],
    module: "attendance",
  },
  { key: "pay", title: "Pay", icon: "tabler-cash", description: "Everyone's current pay, what changed between two dates, and their benefits", needs: ["pay.manage"] },
  { key: "performance", title: "Performance", icon: "tabler-target-arrow", description: "Each person's agreement, review progress, score and overall rating for a year", needs: ["performance.manage"] },
  {
    key: "hiring",
    title: "Hiring",
    icon: "tabler-briefcase",
    description: "Applicants per job opening between two dates, where they came from, how far they got and how long hiring took",
    needs: ["hiring.manage"],
    module: "hiring",
  },
];

const EMPLOYMENT_TYPES = { full_time: "Full time", part_time: "Part time", contract: "Contract", internship: "Internship", temporary: "Temporary" };
const LEAVE_REASONS = {
  resignation: "Resignation",
  termination: "Termination",
  redundancy: "Redundancy",
  retirement: "Retirement",
  end_of_contract: "End of contract",
  other: "Other",
};

const fail = (field, message) => new RequestError([{ field, message }]);
const isDate = (v) => moment(v, "YYYY-MM-DD", true).isValid();
const day = (d) => (d ? moment(d).format("YYYY-MM-DD") : null);
// A report of a module needs the module too (attendance.manage goes with
// it, but say so)
const available = (ctx) =>
  ctx.can("reports.view") ? REPORTS.filter((r) => r.needs.every((k) => ctx.can(k)) && (!r.module || ctx.hasModule(r.module))) : [];

// Dates and the department to filter by: defaults from 1 January to today
function cleanFilters({ from, to }) {
  const f = from || moment().startOf("year").format("YYYY-MM-DD");
  const t = to || moment().format("YYYY-MM-DD");
  if (!isDate(f)) throw fail("from", "Use a date like 2026-01-31");
  if (!isDate(t)) throw fail("to", "Use a date like 2026-12-31");
  if (f > t) throw fail("to", "The end date is before the start date");
  return { from: f, to: t };
}

// Everyone (but invited people) with what the reports need: profile, main
// department, and the day they left if they did
async function staff(departmentId) {
  let users = await User.findAll({
    where: { status: { [Op.in]: ["active", "disabled"] } },
    include: [{ model: EmployeeProfile, as: "profile" }],
    order: [["first_name", "ASC"], ["last_name", "ASC"]],
  });
  const [memberships, departments, leaving] = await Promise.all([
    DepartmentMember.findAll({ order: [["is_primary", "DESC"], ["createdAt", "ASC"]] }),
    Department.findAll({ attributes: ["id", "name"] }),
    Onboarding.findAll({ where: { kind: "offboarding", status: { [Op.ne]: "cancelled" } } }),
  ]);
  const deptName = new Map(departments.map((d) => [d.id, d.name]));
  const mainDept = new Map();
  for (const m of memberships) if (!mainDept.has(m.user_id)) mainDept.set(m.user_id, m.department_id);
  const left = new Map(leaving.map((o) => [o.user_id, o]));

  if (departmentId) {
    const ids = new Set(await withSubDepartments([departmentId]));
    const inDept = new Set(memberships.filter((m) => ids.has(m.department_id)).map((m) => m.user_id));
    users = users.filter((u) => inDept.has(u.id));
  }
  return users.map((u) => {
    const off = left.get(u.id);
    // A turned-off account without offboarding left when it was turned off
    const leftOn = off ? day(off.start_date) : u.status === "disabled" ? day(u.updatedAt) : null;
    return {
      user: u,
      profile: u.profile,
      department: deptName.get(mainDept.get(u.id)) ?? "",
      started: day(u.profile?.start_date) ?? day(u.createdAt),
      left_on: leftOn,
      leave_reason: off?.leave_reason ?? null,
    };
  });
}

// 👉 Chart helpers
const chart = (title, kind, labels, series, format = "number") => ({ title, kind, labels, series, format });
// One bar per category, largest first. counts: Map or [[label, value]]
const ranked = (title, counts, name = "People", format = "number", { keepOrder = false } = {}) => {
  let pairs = [...counts].filter(([, v]) => v);
  if (!keepOrder) pairs = pairs.sort((a, b) => b[1] - a[1] || `${a[0]}`.localeCompare(`${b[0]}`));
  return chart(title, "hbar", pairs.map(([l]) => l), [{ name, data: pairs.map(([, v]) => v) }], format);
};
const countBy = (items, keyOf) => {
  const m = new Map();
  for (const it of items) {
    const k = keyOf(it);
    if (k !== null && k !== undefined) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
};
const monthsBetween = (from, to) => {
  const out = [];
  for (let m = moment(from).startOf("month"); m.isSameOrBefore(moment(to)); m.add(1, "month")) out.push(m.clone());
  return out;
};
const round = (v, places = 2) => Math.round(v * 10 ** places) / 10 ** places;
// Drops charts with nothing to draw
const withData = (charts) => charts.filter((c) => c && c.labels.length && c.series.some((s) => s.data.some((v) => v)));

// Was someone on the books on this day?
const employedOn = (p, d) => p.started <= d && (!p.left_on || p.left_on >= d);

async function peopleReport({ department_id, staff }) {
  const people = await staff(department_id);
  const managerOf = await managersOfAll();
  const managers = people.map((p) => managerOf.get(p.user.id) ?? null);
  const managerIds = [...new Set(managers.filter(Boolean))];
  const managerNames = new Map((await User.findAll({ where: { id: managerIds } })).map((u) => [u.id, u.fullName()]));
  const today = day(new Date());
  const rows = people.map((p, i) => ({
    name: p.user.fullName(),
    email: p.user.email,
    employee_number: p.user.employee_number ?? "",
    job_title: p.profile?.job_title ?? "",
    department: p.department,
    manager: managerNames.get(managers[i]) ?? "",
    employment_type: EMPLOYMENT_TYPES[p.profile?.employment_type] ?? "",
    start_date: p.started,
    status: p.left_on && p.left_on < today ? "Left" : p.user.status === "active" ? "Active" : "Turned off",
  }));
  const current = rows.filter((r) => r.status === "Active").length;
  return {
    columns: [
      { key: "name", label: "Name", type: "text" },
      { key: "email", label: "Email", type: "text" },
      { key: "employee_number", label: "Employee no.", type: "text" },
      { key: "job_title", label: "Job title", type: "text" },
      { key: "department", label: "Department", type: "text" },
      { key: "manager", label: "Manager", type: "text" },
      { key: "employment_type", label: "Employment", type: "text" },
      { key: "start_date", label: "Started", type: "date" },
      { key: "status", label: "Status", type: "text" },
    ],
    rows,
    summary: [
      { label: "People", value: `${rows.length}` },
      { label: "Active", value: `${current}` },
      { label: "Without a manager", value: `${rows.filter((r) => !r.manager && r.status === "Active").length}` },
    ],
    charts: (() => {
      const active = rows.filter((r) => r.status === "Active");
      const SERVICE = [["Under 1 year", 0, 1], ["1–2 years", 1, 2], ["2–5 years", 2, 5], ["5–10 years", 5, 10], ["10+ years", 10, 1000]];
      const years = (r) => moment(today).diff(moment(r.start_date), "days") / 365.25;
      return [
        ranked("People by department", countBy(active, (r) => r.department || "No department")),
        ranked("People by employment type", countBy(active, (r) => r.employment_type || "Not set")),
        chart("Length of service", "bar", SERVICE.map(([l]) => l), [{ name: "People", data: SERVICE.map(([, lo, hi]) => active.filter((r) => years(r) >= lo && years(r) < hi).length) }]),
      ];
    })(),
  };
}

async function headcountReport({ to, department_id, staff }) {
  const people = await staff(department_id);
  const on = people.filter((p) => employedOn(p, to));
  const byDept = new Map();
  for (const p of on) {
    const name = p.department || "No department";
    const row = byDept.get(name) ?? { department: name, people: 0, ...Object.fromEntries(Object.keys(EMPLOYMENT_TYPES).map((k) => [k, 0])), not_set: 0 };
    row.people++;
    if (EMPLOYMENT_TYPES[p.profile?.employment_type]) row[p.profile.employment_type]++;
    else row.not_set++;
    byDept.set(name, row);
  }
  const rows = [...byDept.values()].sort((a, b) => b.people - a.people || a.department.localeCompare(b.department));

  // The last 12 months to `to`: headcount at each month's end
  const months = [];
  for (let i = 11; i >= 0; i--) months.push(moment(to).subtract(i, "months").endOf("month"));
  const labels = months.map((m) => m.format("MMM YYYY"));
  const counts = months.map((m) => {
    const d = moment.min(m, moment(to)).format("YYYY-MM-DD");
    return people.filter((p) => employedOn(p, d)).length;
  });
  const types = Object.entries(EMPLOYMENT_TYPES).filter(([k]) => rows.some((r) => r[k]));
  return {
    columns: [
      { key: "department", label: "Department", type: "text" },
      { key: "people", label: "People", type: "number" },
      ...types.map(([k, label]) => ({ key: k, label, type: "number" })),
      ...(rows.some((r) => r.not_set) ? [{ key: "not_set", label: "Not set", type: "number" }] : []),
    ],
    rows,
    summary: [
      { label: `People on ${moment(to).format("D MMM YYYY")}`, value: `${on.length}` },
      { label: "12 months before", value: `${counts[0]}` },
      { label: "Departments with people", value: `${rows.filter((r) => r.department !== "No department").length}` },
    ],
    charts: [
      chart("Headcount month by month", "line", labels, [{ name: "Headcount", data: counts }]),
      ranked(`People by department on ${moment(to).format("D MMM YYYY")}`, rows.map((r) => [r.department, r.people])),
      ranked("People by employment type", [...types.map(([k, label]) => [label, rows.reduce((n, r) => n + r[k], 0)]), ["Not set", rows.reduce((n, r) => n + r.not_set, 0)]]),
    ],
  };
}

async function joinersLeaversReport({ from, to, department_id, staff }) {
  const people = await staff(department_id);
  const rows = [];
  for (const p of people) {
    const base = { name: p.user.fullName(), job_title: p.profile?.job_title ?? "", department: p.department };
    if (p.started >= from && p.started <= to) rows.push({ ...base, change: "Joined", date: p.started, reason: "" });
    if (p.left_on && p.left_on >= from && p.left_on <= to) rows.push({ ...base, change: "Left", date: p.left_on, reason: LEAVE_REASONS[p.leave_reason] ?? "" });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));

  // Month by month across the period
  const months = monthsBetween(from, to);
  const inMonth = (change) => months.map((m) => rows.filter((r) => r.change === change && moment(r.date).isSame(m, "month")).length);
  const joined = rows.filter((r) => r.change === "Joined").length;
  const leftCount = rows.filter((r) => r.change === "Left").length;
  // Turnover: leavers over the average headcount
  const average = (people.filter((p) => employedOn(p, from)).length + people.filter((p) => employedOn(p, to)).length) / 2;
  return {
    columns: [
      { key: "date", label: "Date", type: "date" },
      { key: "change", label: "", type: "text" },
      { key: "name", label: "Name", type: "text" },
      { key: "job_title", label: "Job title", type: "text" },
      { key: "department", label: "Department", type: "text" },
      { key: "reason", label: "Why they left", type: "text" },
    ],
    rows,
    summary: [
      { label: "Joined", value: `${joined}` },
      { label: "Left", value: `${leftCount}` },
      { label: "Turnover", value: average ? `${Math.round((leftCount / average) * 1000) / 10}%` : "—" },
    ],
    charts: [
      chart("Joined and left, month by month", "bar", months.map((m) => m.format("MMM YYYY")), [
        { name: "Joined", data: inMonth("Joined") },
        { name: "Left", data: inMonth("Left") },
      ]),
      ranked("Why people left", countBy(rows.filter((r) => r.change === "Left"), (r) => r.reason || "Not recorded")),
      ranked("Joiners by department", countBy(rows.filter((r) => r.change === "Joined"), (r) => r.department || "No department")),
      ranked("Leavers by department", countBy(rows.filter((r) => r.change === "Left"), (r) => r.department || "No department")),
    ],
  };
}

async function timeOffReport({ from, to, department_id, staff }) {
  const people = await staff(department_id);
  const ids = people.map((p) => p.user.id);
  const [types, requests] = await Promise.all([
    TimeOffType.findAll({ order: [["name", "ASC"]] }),
    TimeOffRequest.findAll({ where: { user_id: ids, status: "approved", start_date: { [Op.between]: [from, to] } } }),
  ]);
  const used = types.filter((t) => requests.some((r) => r.type_id === t.id));
  const rows = people
    .map((p) => {
      const mine = requests.filter((r) => r.user_id === p.user.id);
      const row = { name: p.user.fullName(), department: p.department, total: 0, requests: mine.length };
      for (const t of used) {
        row[`type_${t.id}`] = mine.filter((r) => r.type_id === t.id).reduce((n, r) => n + r.days, 0);
        row.total += row[`type_${t.id}`];
      }
      return row;
    })
    ;
  const total = rows.reduce((n, r) => n + r.total, 0);
  return {
    columns: [
      { key: "name", label: "Name", type: "text" },
      { key: "department", label: "Department", type: "text" },
      ...used.map((t) => ({ key: `type_${t.id}`, label: t.name, type: "number" })),
      { key: "total", label: "Total days", type: "number" },
      { key: "requests", label: "Requests", type: "number" },
    ],
    rows: rows.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
    summary: [
      { label: "Days taken", value: `${total}` },
      { label: "Requests", value: `${requests.length}` },
      { label: "Average per person", value: people.length ? `${Math.round((total / people.length) * 10) / 10}` : "0" },
    ],
    charts: (() => {
      const days = (list) => list.reduce((n, r) => n + r.days, 0);
      const months = monthsBetween(from, to);
      const deptOf = new Map(people.map((p) => [p.user.id, p.department || "No department"]));
      const byDept = new Map();
      for (const r of requests) byDept.set(deptOf.get(r.user_id), (byDept.get(deptOf.get(r.user_id)) ?? 0) + r.days);
      return [
        ranked("Days by leave type", used.map((t) => [t.name, days(requests.filter((r) => r.type_id === t.id))]), "Days"),
        chart("Days off, month by month", "bar", months.map((m) => m.format("MMM YYYY")), [
          { name: "Days", data: months.map((m) => days(requests.filter((r) => moment(r.start_date).isSame(m, "month")))) },
        ]),
        ranked("Days by department", byDept, "Days"),
      ];
    })(),
  };
}

async function payReport({ from, to, department_id, staff }) {
  const people = (await staff(department_id)).filter((p) => p.user.status === "active");
  const ids = people.map((p) => p.user.id);
  const [entries, enrolments] = await Promise.all([Compensation.findAll({ where: { user_id: ids } }), UserBenefit.findAll({ where: { user_id: ids } })]);
  const totals = {};
  const rows = people.map((p) => {
    const mine = entries.filter((e) => e.user_id === p.user.id);
    const { current } = pay.currentAndUpcoming(mine);
    const changes = mine.filter((e) => {
      const d = pay.startsOn(e);
      return d >= from && d <= to;
    }).length;
    if (current?.pay_per === "month") totals[current.currency] = (totals[current.currency] ?? 0) + Number(current.pay_rate);
    return {
      name: p.user.fullName(),
      department: p.department,
      job_title: p.profile?.job_title ?? "",
      pay_rate: current ? Number(current.pay_rate) : null,
      currency: current?.currency ?? "",
      per: current?.pay_per ?? "",
      paid_as: current ? `${current.pay_schedule === "hourly" ? "Hourly" : "Salary"}, ${current.pay_type === "part_time" ? "part time" : "full time"}` : "",
      since: current ? pay.startsOn(current) : null,
      changes,
      benefits: enrolments.filter((b) => b.user_id === p.user.id && pay.covering(b)).length,
    };
  });
  return {
    columns: [
      { key: "name", label: "Name", type: "text" },
      { key: "department", label: "Department", type: "text" },
      { key: "job_title", label: "Job title", type: "text" },
      { key: "pay_rate", label: "Pay", type: "money" },
      { key: "currency", label: "Currency", type: "text" },
      { key: "per", label: "Per", type: "text" },
      { key: "paid_as", label: "Paid as", type: "text" },
      { key: "since", label: "Since", type: "date" },
      { key: "changes", label: "Changes in period", type: "number" },
      { key: "benefits", label: "Benefits", type: "number" },
    ],
    rows,
    summary: [
      ...Object.entries(totals).map(([c, n]) => ({ label: `Monthly pay (${c})`, value: new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(n) })),
      { label: "Without pay recorded", value: `${rows.filter((r) => r.pay_rate === null).length}` },
      { label: "Pay changes in period", value: `${rows.reduce((n, r) => n + r.changes, 0)}` },
    ],
    charts: (() => {
      // Monthly pay in the most common currency
      const currency = Object.entries(totals).sort((a, b) => b[1] - a[1])[0]?.[0];
      const monthly = rows.filter((r) => r.per === "month" && r.currency === currency);
      const byDept = new Map();
      for (const r of monthly) byDept.set(r.department || "No department", (byDept.get(r.department || "No department") ?? 0) + r.pay_rate);
      const avgDept = [...byDept].map(([d, total]) => [d, round(total / monthly.filter((r) => (r.department || "No department") === d).length)]);
      // Pay ranges: five even steps up to the highest monthly pay
      const max = Math.max(0, ...monthly.map((r) => r.pay_rate));
      const step = max ? Math.pow(10, Math.floor(Math.log10(max / 5))) * Math.ceil(max / 5 / Math.pow(10, Math.floor(Math.log10(max / 5)))) : 0;
      const fmt = (n) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
      const ranges = step ? [0, 1, 2, 3, 4].map((i) => [i * step, (i + 1) * step]) : [];
      const months = monthsBetween(from, to);
      const changes = entries.filter((e) => {
        const d = pay.startsOn(e);
        return d >= from && d <= to;
      });
      return currency
        ? [
            ranked(`Monthly pay by department (${currency})`, byDept, "Monthly pay", "money"),
            ranked(`Average monthly pay by department (${currency})`, avgDept, "Average", "money"),
            chart(`People by monthly pay (${currency})`, "bar", ranges.map(([lo, hi]) => `${fmt(lo)}–${fmt(hi)}`), [
              { name: "People", data: ranges.map(([lo, hi], i) => monthly.filter((r) => r.pay_rate >= lo && (r.pay_rate < hi || (i === 4 && r.pay_rate <= hi))).length) },
            ]),
            chart("Pay changes, month by month", "bar", months.map((m) => m.format("MMM YYYY")), [
              { name: "Changes", data: months.map((m) => changes.filter((e) => moment(pay.startsOn(e)).isSame(m, "month")).length) },
            ]),
          ]
        : [];
    })(),
  };
}

const STAGE_TITLES = { none: "No agreement", draft: "Draft", sent: "Waiting to be agreed", mid_year: "Mid-year review", year_end: "Year-end review", completed: "Completed" };

async function performanceReport({ to, department_id, staff }) {
  const year = moment(to).year();
  const people = (await staff(department_id)).filter((p) => p.user.status === "active");
  const agreements = await PerformanceAgreement.findAll({ where: { period_year: year, employee_id: people.map((p) => p.user.id) } });
  const managerIds = [...new Set(agreements.map((a) => a.manager_id).filter(Boolean))];
  const managerNames = new Map((await User.findAll({ where: { id: managerIds } })).map((u) => [u.id, u.fullName()]));
  const rows = people.map((p) => {
    const a = agreements.find((x) => x.employee_id === p.user.id);
    return {
      name: p.user.fullName(),
      department: p.department,
      manager: a?.manager_id ? managerNames.get(a.manager_id) ?? "" : "",
      stage: STAGE_TITLES[performance.stageOf(a)] ?? "",
      mid_year: a?.employee_initial_review_at && a?.manager_initial_review_at ? "Done" : a ? "Not yet" : "",
      score: a?.score ?? null,
      band: a?.band ?? "",
    };
  });
  const scored = rows.filter((r) => r.score !== null);
  // Every overall rating in the company's order, lowest first, even if nobody has it
  const settingBands = [...((await PerformanceSetting.current())?.bands ?? [])].sort((a, b) => a.min - b.min).map((b) => b.label);
  const bands = [...settingBands, ...new Set(scored.map((r) => r.band).filter((b) => b && !settingBands.includes(b)))];
  const deptScores = new Map();
  for (const r of scored) deptScores.set(r.department || "No department", [...(deptScores.get(r.department || "No department") ?? []), r.score]);
  return {
    columns: [
      { key: "name", label: "Name", type: "text" },
      { key: "department", label: "Department", type: "text" },
      { key: "manager", label: "Manager", type: "text" },
      { key: "stage", label: "Stage", type: "text" },
      { key: "mid_year", label: "Mid-year review", type: "text" },
      { key: "score", label: "Score", type: "number" },
      { key: "band", label: "Overall rating", type: "text" },
    ],
    rows,
    summary: [
      { label: `${year} agreements`, value: `${agreements.length} of ${people.length}` },
      { label: "Completed", value: `${agreements.filter((a) => a.status === "completed").length}` },
      { label: "Average score", value: scored.length ? (scored.reduce((n, r) => n + r.score, 0) / scored.length).toFixed(2) : "—" },
    ],
    charts: [
      // Highest rating first, in the scale's order
      chart("Overall ratings", "hbar", [...bands].reverse(), [{ name: "People", data: [...bands].reverse().map((b) => scored.filter((r) => r.band === b).length) }]),
      ranked("Average score by department", [...deptScores].map(([d, list]) => [d, round(list.reduce((n, v) => n + v, 0) / list.length)]), "Average score", "decimal"),
      ranked(
        "Where reviews are",
        Object.values(STAGE_TITLES).map((t) => [t, rows.filter((r) => r.stage === t).length]),
        "People",
        "number",
        { keepOrder: true },
      ),
      ranked(
        "Mid-year reviews done, by department",
        [...countBy(rows.filter((r) => r.stage), (r) => r.department || "No department")].map(([d, n]) => [
          d,
          Math.round((rows.filter((r) => (r.department || "No department") === d && r.mid_year === "Done").length / n) * 100),
        ]),
        "Done",
        "percent",
      ),
    ],
  };
}

// The attendance report: each person's days between two dates, by the
// statuses in helpers/attendanceTeam.js. Days before someone started or
// after they left don't count.
const MAX_ATTENDANCE_DAYS = 366;
async function attendanceReport({ from, to, department_id, company, staff }) {
  const team = require("./attendanceTeam");
  if (moment(to).diff(moment(from), "days") + 1 > MAX_ATTENDANCE_DAYS) throw fail("from", "Choose a year or less");
  const people = (await staff(department_id)).filter((p) => p.started <= to && (!p.left_on || p.left_on >= from));
  const { byUser } = await team.cells(people.map((p) => p.user), company, { from, to });
  const hm = (m) => Math.round((m / 60) * 10) / 10;
  const rows = people.map((p) => {
    const days = byUser.get(Number(p.user.id)).filter((c) => !p.left_on || c.date <= p.left_on);
    const n = (fn) => days.filter(fn).length;
    const present = n((c) => c.entries.length > 0);
    const absent = n((c) => c.status === "absent");
    const minutes = days.reduce((sum, c) => sum + c.minutes, 0);
    // Expected: working days they were there for, less leave and holidays
    const expected = present + absent;
    return {
      name: p.user.fullName(),
      department: p.department,
      expected,
      present,
      late: n((c) => c.late),
      left_early: n((c) => c.left_early),
      absent,
      on_leave: n((c) => c.status === "on_leave"),
      not_clocked_out: n((c) => c.auto_closed),
      away: n((c) => c.away),
      hours: hm(minutes),
      average: present ? hm(minutes / present) : 0,
      rate: expected ? Math.round((present / expected) * 100) : null,
    };
  });
  const sum = (k) => rows.reduce((t, r) => t + (r[k] || 0), 0);
  const expected = sum("expected");
  return {
    columns: [
      { key: "name", label: "Name", type: "text" },
      { key: "department", label: "Department", type: "text" },
      { key: "expected", label: "Working days", type: "number" },
      { key: "present", label: "Present", type: "number" },
      { key: "late", label: "Late", type: "number" },
      { key: "left_early", label: "Left early", type: "number" },
      { key: "absent", label: "Absent", type: "number" },
      { key: "on_leave", label: "On leave", type: "number" },
      { key: "not_clocked_out", label: "Didn't clock out", type: "number" },
      { key: "away", label: "Away", type: "number" },
      { key: "hours", label: "Hours", type: "number" },
      { key: "average", label: "Hours a day", type: "number" },
      { key: "rate", label: "Attendance %", type: "number" },
    ],
    rows: rows.sort((a, b) => (a.rate ?? 101) - (b.rate ?? 101) || a.name.localeCompare(b.name)),
    summary: [
      { label: "Attendance", value: expected ? `${Math.round((sum("present") / expected) * 100)}%` : "–" },
      { label: "Days late", value: `${sum("late")}` },
      { label: "Days absent", value: `${sum("absent")}` },
      { label: "Hours worked", value: `${Math.round(sum("hours")).toLocaleString("en-GB")}` },
    ],
    charts: (() => {
      if (!rows.length) return [];
      const byDept = new Map();
      for (const r of rows) {
        const d = r.department || "No department";
        const t = byDept.get(d) ?? { present: 0, expected: 0 };
        t.present += r.present;
        t.expected += r.expected;
        byDept.set(d, t);
      }
      // Late arrivals by weekday
      const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
      const late = WEEKDAYS.map(() => 0);
      for (const p of people) for (const c of byUser.get(Number(p.user.id))) if (c.late) late[(moment(c.date).isoWeekday() + 6) % 7]++;
      const days = late.slice(5).some(Boolean) ? WEEKDAYS : WEEKDAYS.slice(0, 5);
      return [
        chart("Days by status", "hbar", ["Present", "Late", "Left early", "Absent", "On leave"], [
          { name: "Days", data: [sum("present"), sum("late"), sum("left_early"), sum("absent"), sum("on_leave")] },
        ]),
        ranked("Attendance by department", [...byDept].filter(([, t]) => t.expected).map(([d, t]) => [d, Math.round((t.present / t.expected) * 100)]), "Attendance", "percent"),
        chart("Late arrivals by day of the week", "bar", days, [{ name: "Late arrivals", data: late.slice(0, days.length) }]),
      ];
    })(),
  };
}

const SOURCE_TITLES = { careers_form: "Careers page", referral: "Referral", email: "Email", other: "Other", other_job: "Another job opening" };
// The hiring stages in order, and how far each applicant got: the furthest
// stage they reached, whatever happened after
const FUNNEL = [
  ["submitted", "Applied"],
  ["screening", "Screening"],
  ["shortlisted", "Shortlisted"],
  ["interviewing", "Interviewing"],
  ["offered", "Offered"],
  ["hired", "Hired"],
];
const VACANCY_STATUS = { draft: "Draft", published: "Open", closed: "Closed" };

async function hiringReport({ from, to, department_id }) {
  const deptIds = department_id ? await withSubDepartments([department_id]) : null;
  const [vacancies, departments] = await Promise.all([
    JobVacancy.findAll({ where: deptIds ? { department_id: deptIds } : {}, order: [["createdAt", "ASC"]] }),
    Department.findAll({ attributes: ["id", "name"] }),
  ]);
  const deptName = new Map(departments.map((d) => [d.id, d.name]));
  const start = moment(from).startOf("day").toDate();
  const end = moment(to).endOf("day").toDate();
  const applications = await JobApplication.findAll({
    where: { job_vacancy_id: vacancies.map((v) => v.id), createdAt: { [Op.between]: [start, end] } },
  });
  const history = await JobApplicationStageHistory.findAll({ where: { job_application_id: applications.map((a) => a.id) } });
  const reached = new Map(applications.map((a) => [a.id, new Set(["submitted", a.stage])]));
  const hiredAt = new Map();
  for (const h of history) {
    reached.get(h.job_application_id)?.add(h.to_stage);
    if (h.to_stage === "hired") hiredAt.set(h.job_application_id, h.createdAt);
  }
  // Stages skipped on the way count as reached
  const furthest = (id) => Math.max(...[...reached.get(id)].map((s) => FUNNEL.findIndex(([k]) => k === s)));
  const daysToHire = (a) => {
    const at = hiredAt.get(a.id) ?? (a.stage === "hired" ? a.stage_changed_at : null);
    return at ? Math.max(0, moment(at).diff(moment(a.createdAt), "days")) : null;
  };

  const rows = vacancies
    .map((v) => {
      const mine = applications.filter((a) => a.job_vacancy_id === v.id);
      const hired = mine.filter((a) => a.stage === "hired");
      const times = hired.map(daysToHire).filter((d) => d !== null);
      return {
        job: v.title,
        department: deptName.get(v.department_id) ?? "",
        status: VACANCY_STATUS[v.status] ?? v.status,
        opened: day(v.published_at),
        openings: v.openings ?? 1,
        applicants: mine.length,
        in_progress: mine.filter((a) => ["submitted", "screening", "shortlisted", "interviewing", "offered", "on_hold"].includes(a.stage)).length,
        interviewed: mine.filter((a) => furthest(a.id) >= 3).length,
        offered: mine.filter((a) => furthest(a.id) >= 4).length,
        hired: hired.length,
        rejected: mine.filter((a) => a.stage === "rejected").length,
        days_to_hire: times.length ? Math.round(times.reduce((n, d) => n + d, 0) / times.length) : null,
      };
    })
    .filter((r) => r.applicants || r.status === "Open");

  const months = monthsBetween(from, to);
  const hiredApps = applications.filter((a) => a.stage === "hired");
  const times = hiredApps.map(daysToHire).filter((d) => d !== null);
  const offered = applications.filter((a) => furthest(a.id) >= 4).length;
  return {
    columns: [
      { key: "job", label: "Job opening", type: "text" },
      { key: "department", label: "Department", type: "text" },
      { key: "status", label: "Status", type: "text" },
      { key: "opened", label: "Opened", type: "date" },
      { key: "openings", label: "Openings", type: "number" },
      { key: "applicants", label: "Applicants", type: "number" },
      { key: "in_progress", label: "In progress", type: "number" },
      { key: "interviewed", label: "Interviewed", type: "number" },
      { key: "offered", label: "Offered", type: "number" },
      { key: "hired", label: "Hired", type: "number" },
      { key: "rejected", label: "Not taken forward", type: "number" },
      { key: "days_to_hire", label: "Days to hire", type: "number" },
    ],
    rows,
    summary: [
      { label: "Applicants", value: `${applications.length}` },
      { label: "Hired", value: `${hiredApps.length}` },
      { label: "Offers accepted", value: offered ? `${Math.round((hiredApps.length / offered) * 100)}%` : "—" },
      { label: "Average days to hire", value: times.length ? `${Math.round(times.reduce((n, d) => n + d, 0) / times.length)}` : "—" },
    ],
    charts: [
      chart("How far applicants got", "hbar", FUNNEL.map(([, t]) => t), [{ name: "Applicants", data: FUNNEL.map((_, i) => applications.filter((a) => furthest(a.id) >= i).length) }]),
      chart("Applicants, month by month", "bar", months.map((m) => m.format("MMM YYYY")), [
        { name: "Applied", data: months.map((m) => applications.filter((a) => moment(a.createdAt).isSame(m, "month")).length) },
        { name: "Hired", data: months.map((m) => hiredApps.filter((a) => moment(hiredAt.get(a.id) ?? a.stage_changed_at).isSame(m, "month")).length) },
      ]),
      ranked("Where applicants came from", countBy(applications, (a) => SOURCE_TITLES[a.source] ?? "Other"), "Applicants"),
      ranked("Applicants by job opening", rows.map((r) => [r.job, r.applicants]), "Applicants"),
    ],
  };
}

const BUILDERS = {
  people: peopleReport,
  headcount: headcountReport,
  joiners_leavers: joinersLeaversReport,
  time_off: timeOffReport,
  attendance: attendanceReport,
  pay: payReport,
  performance: performanceReport,
  hiring: hiringReport,
};

// (`staff`: how to get the people; the overview shares one load of them)
async function run(ctx, { key, from, to, department_id }, load = staff) {
  ctx.need("reports.view", "see reports");
  const meta = REPORTS.find((r) => r.key === key);
  if (!meta) throw new Error("There's no such report");
  for (const k of meta.needs) ctx.need(k, `see the ${meta.title.toLowerCase()} report`);
  if (meta.module && !ctx.hasModule(meta.module)) throw fail("key", `${meta.title} isn't part of your company's StaFlow plan`);
  const filters = { ...cleanFilters({ from, to }), department_id: department_id ? Number(department_id) : null };
  const out = await BUILDERS[key]({ ...filters, company: ctx.company, staff: load });
  return { key, title: meta.title, description: meta.description, from: filters.from, to: filters.to, ...out, charts: withData(out.charts ?? []) };
}

/**
 * Every report the caller can run, for the overview page: each one's
 * headline numbers and its first chart, for the same dates. A report that
 * fails is left out rather than failing the page.
 */
async function overview(ctx, { from, to, department_id }) {
  ctx.need("reports.view", "see reports");
  const out = [];
  // Nearly every report starts from the same people
  let people = null;
  const once = (id) => (people ??= staff(id));
  for (const meta of available(ctx)) {
    try {
      // The attendance report covers a year at most
      const f = meta.key === "attendance" && from && to && moment(to).diff(moment(from), "days") > 365 ? moment(to).subtract(1, "year").add(1, "day").format("YYYY-MM-DD") : from;
      const r = await run(ctx, { key: meta.key, from: f, to, department_id }, once);
      out.push({ key: meta.key, title: meta.title, description: meta.description, icon: meta.icon, from: r.from, to: r.to, summary: r.summary, chart: r.charts[0] ?? null });
    } catch (e) {
      if (process.env.NODE_ENV !== "test") console.warn(`Report overview: ${meta.key} failed`, e.message);
    }
  }
  return out;
}

module.exports = { REPORTS, available, run, overview };
