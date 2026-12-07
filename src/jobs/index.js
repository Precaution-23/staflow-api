const cron = require("node-cron");
const { cleanupPendingUploads } = require("../helpers/files");

// Scheduled work, started with the API (server clock)
const JOBS = [
  {
    name: "Remove uploads that were never completed",
    schedule: "15 3 * * *",
    run: () => cleanupPendingUploads(24),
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
