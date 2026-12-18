// 👉 Files attached to performance reviews: the evidence behind a rating
//
// In a mid-year or year-end review, the person and their manager each
// attach up to 5 files (PDF, Word, Excel or images, 10 MB each), each
// optionally tagged with the objective it supports. A manager can also
// attach files to an improvement plan check-in.
//
// - Uploading: the browser sends the file straight to storage (area
//   "performance", helpers/files.js), then attach() links it here.
// - Changing: only while that side's review for the stage is open. Once
//   it's submitted the files are locked; HR reopening the review unlocks
//   them.
// - Seeing: as with ratings. Each side sees its own files, and the other
//   side's once that side has submitted the stage. HR sees them all.
//   Improvement plan files: whoever can see the plan.
const { models } = require("../../database/models");
const RequestError = require("../utils/RequestError");
const { fileUrl, deleteFile } = require("./files");
const p = require("./performance");

const { PerformanceAttachment, PerformanceObjective, File, User } = models;

const MAX_PER_REVIEW = 5;
const fail = (field, message) => new RequestError([{ field, message }]);

// A file the caller has just uploaded for this, and hasn't used anywhere
async function freshFile(ctx, fileId) {
  const file = fileId ? await File.findByPk(fileId) : null;
  const used = file && (await PerformanceAttachment.count({ where: { file_id: file.id } }));
  if (!file || file.area !== "performance" || file.status !== "ready" || Number(file.owner_id) !== Number(ctx.user.id) || used)
    throw fail("file_id", "Upload the file again");
  return file;
}

async function checkObjective(a, objectiveId) {
  if (objectiveId === null || objectiveId === undefined || objectiveId === "") return null;
  const o = await PerformanceObjective.findByPk(objectiveId);
  if (!o || o.agreement_id !== a.id) throw fail("objective_id", "Choose one of the agreement's objectives");
  return o.id;
}

// The caller's side, if their review for the stage is open for changes
function openSide(ctx, a, stage) {
  const side = p.roleIn(ctx, a);
  if (side !== "employee" && side !== "manager") throw new Error("Only the person and their manager add files to their reviews");
  try {
    p.checkReviewOpen(a, side, stage);
  } catch (e) {
    if (/already submitted/.test(e.message)) throw new Error(`Your ${p.stageName(stage)} review is submitted, so its files are locked. HR can reopen it.`);
    throw e;
  }
  return side;
}

/**
 * Links a file the caller uploaded to their review for a stage (initial or
 * final), optionally tagged with one of the agreement's objectives.
 */
async function attach(ctx, a, { stage, file_id: fileId, objective_id: objectiveId }) {
  const side = openSide(ctx, a, stage);
  const count = await PerformanceAttachment.count({ where: { agreement_id: a.id, stage, side } });
  if (count >= MAX_PER_REVIEW) throw fail("file_id", `Up to ${MAX_PER_REVIEW} files a review. Remove one first.`);
  const file = await freshFile(ctx, fileId);
  return PerformanceAttachment.create({
    file_id: file.id,
    agreement_id: a.id,
    stage,
    side,
    objective_id: await checkObjective(a, objectiveId),
    uploaded_by: ctx.user.id,
  });
}

// The attachment and its agreement, if the caller may change it
async function mine(ctx, id) {
  const att = await PerformanceAttachment.findByPk(id);
  if (!att || !att.agreement_id) throw new Error("File not found");
  const a = await p.agreementFor(ctx, att.agreement_id);
  const side = openSide(ctx, a, att.stage);
  if (side !== att.side) throw new Error("You can only change your own review's files");
  return { att, a };
}

// Tags a file with an objective, or none (null)
async function setObjective(ctx, id, objectiveId) {
  const { att, a } = await mine(ctx, id);
  return att.update({ objective_id: await checkObjective(a, objectiveId) });
}

async function remove(ctx, id) {
  const { att } = await mine(ctx, id);
  const file = await File.findByPk(att.file_id);
  await att.destroy();
  await deleteFile(file);
  return true;
}

/**
 * An agreement's files the caller may see, oldest first: their own side's,
 * the other side's once it has submitted that stage, all of them for HR.
 */
async function forAgreement(ctx, a) {
  const role = p.roleIn(ctx, a);
  const rows = await PerformanceAttachment.findAll({ where: { agreement_id: a.id }, order: [["createdAt", "ASC"], ["id", "ASC"]] });
  return rows.filter((r) => role === "hr" || r.side === role || !!a[`${r.side}_${r.stage}_review_at`]);
}

// 👉 Improvement plans: files on a check-in, given when it's added

// Checks the files for a new check-in before anything is saved
async function checkPlanFiles(ctx, fileIds = []) {
  const ids = [...new Set((fileIds ?? []).map(String))];
  if (ids.length > MAX_PER_REVIEW) throw fail("file_ids", `Up to ${MAX_PER_REVIEW} files a check-in`);
  const files = [];
  for (const id of ids) files.push(await freshFile(ctx, id));
  return files;
}

const attachToPlanReview = (ctx, plan, review, files) =>
  PerformanceAttachment.bulkCreate(files.map((f) => ({ file_id: f.id, plan_id: plan.id, plan_review_id: review.id, uploaded_by: ctx.user.id })));

const forPlanReview = (review) => PerformanceAttachment.findAll({ where: { plan_review_id: review.id }, order: [["id", "ASC"]] });

// Before an agreement or plan is deleted: its files go too
async function removeAllFor({ agreementId, planId }) {
  const rows = await PerformanceAttachment.findAll({ where: agreementId ? { agreement_id: agreementId } : { plan_id: planId } });
  for (const r of rows) await deleteFile(await File.findByPk(r.file_id));
}

// 👉 What the API gives out for one
async function view(ctx, att, a = null) {
  const [file, uploader] = await Promise.all([File.findByPk(att.file_id), att.uploaded_by ? User.findByPk(att.uploaded_by) : null]);
  let canRemove = false;
  if (a && Number(att.uploaded_by) === Number(ctx.user.id)) {
    try {
      canRemove = openSide(ctx, a, att.stage) === att.side;
    } catch {
      canRemove = false;
    }
  }
  return {
    id: att.id,
    stage: att.stage,
    side: att.side,
    objective_id: att.objective_id,
    name: file?.original_name ?? "File",
    content_type: file?.content_type ?? null,
    size: file?.size ?? 0,
    url: file ? await fileUrl(file) : null,
    uploaded_by_name: uploader ? uploader.fullName() : null,
    created_at: att.createdAt.toISOString(),
    can_remove: canRemove,
  };
}

module.exports = {
  MAX_PER_REVIEW,
  attach,
  setObjective,
  remove,
  forAgreement,
  checkPlanFiles,
  attachToPlanReview,
  forPlanReview,
  removeAllFor,
  view,
};
