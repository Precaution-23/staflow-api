// What a new company's time off starts with. HR changes all of it in
// Settings › Time off. Used when a company is created (helpers/companies.js)
// and by the migration that added time off, for companies that already
// existed.

// Every company: Annual and Sick. HR adds any others.
const TYPES = [
  {
    name: "Annual",
    color: "#7367F0",
    day_count: "working",
    days_per_year: 15,
    min_notice_days: 7,
    allow_backdate: false,
    document_after_days: null,
    remind_unused: true,
  },
  {
    name: "Sick",
    color: "#FF4C51",
    day_count: "working",
    days_per_year: 5,
    min_notice_days: 0,
    allow_backdate: true,
    document_after_days: 2,
    remind_unused: false,
  },
];

// Fixed-date public holidays by country, each stored once and repeating
// every year from 2026. Holidays whose date moves (Easter, Eid, …) aren't
// here: HR adds them each year. Companies elsewhere add their own.
const HOLIDAYS = {
  // Public Holidays (Amendment) Act, 2025
  GH: [
    ["2026-01-01", "New Year's Day"],
    ["2026-01-07", "Constitution Day"],
    ["2026-03-06", "Independence Day"],
    ["2026-05-01", "May Day"],
    ["2026-07-01", "Republic Day"],
    ["2026-08-04", "Founders' Day"],
    ["2026-09-21", "Kwame Nkrumah Memorial Day"],
    ["2026-12-25", "Christmas Day"],
    ["2026-12-26", "Boxing Day"],
  ],
};

/**
 * Adds the starting leave types, settings and the country's holidays for a
 * company. Runs inside the company-creating transaction, as the company.
 */
async function seedTimeOff(companyId, country, transaction) {
  const { models } = require("../../database/models");
  const { TimeOffType, TimeOffSetting, PublicHoliday } = models;
  await TimeOffSetting.create({ company_id: companyId }, { transaction });
  await TimeOffType.bulkCreate(
    TYPES.map((t, position) => ({ ...t, company_id: companyId, position })),
    { transaction },
  );
  const holidays = HOLIDAYS[`${country ?? ""}`.toUpperCase()] ?? [];
  if (holidays.length) {
    await PublicHoliday.bulkCreate(
      holidays.map(([date, name]) => ({ company_id: companyId, date, name, recurring: true })),
      { transaction },
    );
  }
}

module.exports = { TYPES, HOLIDAYS, seedTimeOff };
