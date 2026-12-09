const cron = require("node-cron");
const { cleanupPendingUploads } = require("../helpers/files");
const { cleanupPendingSignups } = require("../helpers/signups");
const daily = require("./daily");

// Scheduled work, started with the API (server clock)
const JOBS = [
  {
    name: "Remove uploads that were never completed",
    schedule: "15 3 * * *",
    run: () => cleanupPendingUploads(24),
  },
  {
    name: "Remove sign-up links that are a week past expiring",
    schedule: "20 3 * * *",
    run: () => cleanupPendingSignups(),
  },
  {
    // Each company's at 8am its time. Time off: approver reminders, unused
    // leave, Monday's who's off digest, 1 November's holiday reminder.
    // Documents: expiring in 30 and 7 days.
    name: "Daily reminders",
    schedule: "2 * * * *",
    run: () => daily.dailyRun(),
  },
];

function start() {
  if (process.env.NODE_ENV === "test") return;
  JOBS.forEach((job) =>
    cron.schedule(job.schedule, () =>
      Promise.resolve()
        .then(job.run)
        .catch((e) => console.error(`Job failed: ${job.name}`, e)),
    ),
  );
}

module.exports = { start, JOBS };
