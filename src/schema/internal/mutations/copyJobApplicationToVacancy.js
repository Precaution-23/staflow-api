const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { UniqueConstraintError } = require("sequelize");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const storage = require("../../../utils/storage");
const { storeDocument } = require("../../../helpers/files");
const { needHR } = require("../../../helpers/hiringAccess");
const a = require("../../../helpers/jobApplication");
const { afterApply } = require("../../../helpers/aiScreening");

const { File, JobVacancy, JobApplication, JobApplicationNote } = models;
const STARTING_STAGES = ["screening", "shortlisted"];
const DUPLICATE = "This candidate already has an application for that job";

module.exports = {
  type: T.JobApplicationType,
  description: "Consider a candidate who is open to other roles for another job: copies their details and CV into a new application there",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID), description: "The application to copy" },
    job_vacancy_id: { type: new GraphQLNonNull(GraphQLID), description: "The other job" },
    stage: { type: GraphQLString, description: "screening | shortlisted. Defaults to screening" },
    note: { type: GraphQLString, description: "Why, e.g. Strong compliance background. Saved as a note" },
  },
  async resolve(_, args, context) {
    const { user } = await needHR(context, "copy applications");
    const source = await JobApplication.findByPk(args.id);
    if (!source) throw new Error("Job application not found");
    if (!source.open_to_other_roles) {
      throw new Error("This candidate hasn't agreed to be considered for other roles. Ask them first, then mark them as open to other roles");
    }
    const stage = args.stage || "screening";
    if (!STARTING_STAGES.includes(stage)) throw new Error(`Stage must be one of: ${STARTING_STAGES.join(", ")}`);
    const target = await JobVacancy.findByPk(args.job_vacancy_id);
    if (!target) throw new Error("Job vacancy not found");
    if (target.id === source.job_vacancy_id) throw new Error("Pick a different job");
    if (target.status === "draft") throw new Error("Publish that job before adding candidates to it");
    if (await JobApplication.findOne({ where: { job_vacancy_id: target.id, email: source.email } })) throw new Error(DUPLICATE);
    const fromVacancy = await JobVacancy.findByPk(source.job_vacancy_id);

    // The new application gets its own copy of the CV
    const cv = await File.findByPk(source.cv_file_id);
    if (!cv) throw new Error("This candidate's CV is missing");
    const data = (await storage.read(cv.bucket, cv.path)).toString("base64");
    const copyCv = await storeDocument("hiring", { file_name: cv.original_name, file_type: cv.content_type, data }, { field: "cv", label: "CV", uploadedBy: user.id });
    try {
      const now = new Date();
      const created = await sequelize.transaction(async (transaction) => {
        const copy = await JobApplication.create(
          {
            job_vacancy_id: target.id,
            first_name: source.first_name,
            last_name: source.last_name,
            email: source.email,
            phone: source.phone,
            linkedin_url: source.linkedin_url,
            portfolio_url: source.portfolio_url,
            cv_file_id: copyCv.id,
            source: "other_job",
            source_application_id: source.id,
            open_to_other_roles: true,
            stage,
            stage_changed_at: now,
            stage_changed_by: user.id,
          },
          { transaction },
        );
        await a.firstHistory(copy, stage, user.id, transaction);
        const why = a.isBlank(args.note) ? "" : `: ${`${args.note}`.trim()}`;
        await JobApplicationNote.create(
          { job_application_id: copy.id, author_id: user.id, body: `Copied from their application for ${fromVacancy ? fromVacancy.title : "another job"}${why}` },
          { transaction },
        );
        return copy;
      });
      afterApply(created);
      return created;
    } catch (error) {
      await a.removeFiles([copyCv]);
      if (error instanceof UniqueConstraintError) throw new Error(DUPLICATE);
      throw error;
    }
  },
};
