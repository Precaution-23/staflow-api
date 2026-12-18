const { GraphQLNonNull, GraphQLString, GraphQLBoolean, GraphQLList } = require("graphql");
const { UniqueConstraintError } = require("sequelize");
const { sequelize, models } = require("../../../../database/models");
const T = require("../../types/hiring");
const tenancy = require("../../../utils/tenancy");
const { companyHas } = require("../../../helpers/plans");
const RequestError = require("../../../utils/RequestError");
const a = require("../../../helpers/jobApplication");
const { afterApply } = require("../../../helpers/aiScreening");
const { activeQuestions, checkAnswers } = require("../../../helpers/jobQuestions");

const { Company, JobVacancy, JobApplication, JobApplicationAnswer } = models;

const RECEIVED = { success: true, message: "Thank you. Your application has been received" };
const DUPLICATE = "You have already applied for this vacancy with this email";
const CLOSED = "This vacancy is no longer accepting applications";

module.exports = {
  type: T.ApplyResultType,
  description: `Submit a job application from the careers page. No sign-in needed. Files are base64 (PDF or Word, up to ${a.MAX_FILE_MB} MB each)`,
  args: {
    slug: { type: new GraphQLNonNull(GraphQLString), description: "The vacancy's link slug" },
    first_name: { type: new GraphQLNonNull(GraphQLString) },
    last_name: { type: new GraphQLNonNull(GraphQLString) },
    email: { type: new GraphQLNonNull(GraphQLString) },
    phone: { type: new GraphQLNonNull(GraphQLString) },
    linkedin_url: { type: GraphQLString },
    portfolio_url: { type: GraphQLString },
    cv_file_name: { type: new GraphQLNonNull(GraphQLString) },
    cv_file_type: { type: new GraphQLNonNull(GraphQLString), description: "MIME type, e.g. application/pdf" },
    cv_data: { type: new GraphQLNonNull(GraphQLString), description: "Base64 file contents" },
    open_to_other_roles: { type: GraphQLBoolean, description: "Agreed to be considered for other suitable roles" },
    answers: {
      type: new GraphQLList(new GraphQLNonNull(T.JobApplicationAnswerInput)),
      description: "Answers to the job's extra questions (openJobVacancy.questions)",
    },
    cover_letter_file_name: { type: GraphQLString },
    cover_letter_file_type: { type: GraphQLString },
    cover_letter_data: { type: GraphQLString, description: "Base64 file contents. Optional, but send all three cover letter fields together" },
    website: { type: GraphQLString, description: "Spam trap. Render as a hidden input and leave it empty; filled-in submissions are discarded" },
  },
  async resolve(_, args, context) {
    if (args.website && `${args.website}`.trim() !== "") return RECEIVED;
    if (a.isRateLimited(context.ip)) throw new Error("Too many applications from this connection. Please try again later");

    const [[row]] = await sequelize.query("SELECT staflow_vacancy_company(:slug) AS id", { replacements: { slug: args.slug } });
    if (!row?.id || !(await companyHas(row.id, "hiring"))) throw new Error(CLOSED);

    return tenancy.switchTo({ companyId: row.id }, async () => {
      const vacancy = await JobVacancy.findOne({ where: { ...JobVacancy.openWhere(), slug: args.slug } });
      if (!vacancy) throw new Error(CLOSED);
      const errors = a.validateApplication(args);
      if (errors.length) throw new RequestError(errors);
      const answers = checkAnswers(await activeQuestions(vacancy.id), args.answers);
      const params = a.applicantParams(args);
      if (await JobApplication.findOne({ where: { job_vacancy_id: vacancy.id, email: params.email } })) throw new Error(DUPLICATE);

      a.recordApplication(context.ip);
      const { columns, files } = await a.storeApplicationFiles(args);
      let application;
      try {
        application = await sequelize.transaction(async (transaction) => {
          const created = await JobApplication.create(
            { ...params, ...columns, job_vacancy_id: vacancy.id, stage: "submitted", source: "careers_form", open_to_other_roles: args.open_to_other_roles === true },
            { transaction },
          );
          await a.firstHistory(created, "submitted", null, transaction);
          if (answers.length) await JobApplicationAnswer.bulkCreate(answers.map((x) => ({ ...x, job_application_id: created.id })), { transaction });
          return created;
        });
      } catch (error) {
        await a.removeFiles(files);
        if (error instanceof UniqueConstraintError) throw new Error(DUPLICATE);
        throw error;
      }
      const company = await Company.findByPk(row.id);
      a.sendApplicationReceived(company, application, vacancy);
      a.sendApplicationAlert(company, application, vacancy).catch((e) => console.error("Application alert failed:", e.message));
      afterApply(application);
      return RECEIVED;
    });
  },
};
