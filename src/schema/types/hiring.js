const {
  GraphQLObjectType,
  GraphQLInputObjectType,
  GraphQLNonNull,
  GraphQLList,
  GraphQLID,
  GraphQLInt,
  GraphQLFloat,
  GraphQLString,
  GraphQLBoolean,
} = require("graphql");
const { Op } = require("sequelize");
const { models } = require("../../../database/models");
const { fileUrl } = require("../../helpers/files");
const { PANEL_STAGES, who, visibleEvaluations } = require("../../helpers/hiringAccess");
const { summarise, SCALE } = require("../../helpers/evaluation");
const { answerText, activeQuestions, TYPES: QUESTION_TYPES } = require("../../helpers/jobQuestions");
const { sessionInterviews } = require("../../helpers/jobPanel");
const aiScreening = require("../../helpers/aiScreening");

// Hiring types, with yep-api's names and fields so the screens match yep-web

const {
  User,
  File,
  Department,
  EvaluationForm,
  EvaluationFormCriterion,
  JobVacancy,
  JobVacancyQuestion,
  JobVacancyPanelNotice,
  JobApplication,
  JobApplicationAnswer,
  JobApplicationNote,
  JobApplicationStageHistory,
  JobApplicationInterview,
  JobApplicationEvaluation,
  JobApplicationOffer,
  JobApplicationScreening,
  JobVacancy: Vacancy,
  Onboarding,
  OnboardingTask,
} = models;

const nn = (t) => new GraphQLNonNull(t);
const list = (t) => nn(new GraphQLList(nn(t)));
const str = { type: GraphQLString };
const nnStr = { type: nn(GraphQLString) };
const nnId = { type: nn(GraphQLID) };
const date = (field) => ({ type: GraphQLString, resolve: (r) => (r[field] instanceof Date ? r[field].toISOString() : r[field] ?? null) });
const stamp = (field) => ({ ...date(field), type: nn(GraphQLString) });
const num = (field) => ({ type: GraphQLFloat, resolve: (r) => (r[field] == null ? null : Number(r[field])) });
const userById = (field) => ({ type: HiringPersonType, resolve: (r) => (r[field] ? User.findByPk(r[field]) : null) });
const usersByIds = (field) => ({
  type: list(HiringPersonType),
  resolve: async (r) => {
    const ids = r[field] || [];
    if (!ids.length) return [];
    const users = await User.findAll({ where: { id: ids } });
    return ids.map((id) => users.find((u) => u.id === id)).filter(Boolean);
  },
});
const fileField = (idField, prop) => ({
  type: GraphQLString,
  resolve: async (r) => {
    if (!r[idField]) return null;
    r._files ??= {};
    r._files[idField] ??= await File.findByPk(r[idField]);
    return r._files[idField]?.[prop] ?? null;
  },
});

// A person, as hiring shows them (yep's SimpleUserType): avatar is a link
const HiringPersonType = new GraphQLObjectType({
  name: "HiringPerson",
  fields: () => ({
    id: nnId,
    full_name: { ...nnStr, resolve: (u) => u.fullName() },
    first_name: nnStr,
    last_name: nnStr,
    email: nnStr,
    avatar: {
      type: GraphQLString,
      resolve: async (u) => (u.avatar_file_id ? fileUrl(await File.findByPk(u.avatar_file_id)) : null),
    },
    job_title: {
      type: GraphQLString,
      resolve: async (u) => (await models.EmployeeProfile.findOne({ where: { user_id: u.id }, attributes: ["job_title"] }))?.job_title ?? null,
    },
  }),
});

const HiringDepartmentType = new GraphQLObjectType({
  name: "HiringDepartment",
  fields: { id: nnId, name: nnStr },
});

// ---------------------------------------------------------------------------
// Evaluation forms and evaluations
// ---------------------------------------------------------------------------

const EvaluationScaleOptionType = new GraphQLObjectType({
  name: "EvaluationScaleOption",
  fields: { value: { type: nn(GraphQLInt) }, label: nnStr, description: nnStr },
});
const EvaluationOptionsType = new GraphQLObjectType({
  name: "EvaluationOptions",
  fields: { scale: { type: list(EvaluationScaleOptionType), resolve: () => SCALE } },
});

const EvaluationFormCriterionType = new GraphQLObjectType({
  name: "EvaluationFormCriterion",
  fields: { id: nnId, title: nnStr, guidance: str, weight: { type: nn(GraphQLInt), description: "Percent" }, position: { type: nn(GraphQLInt) } },
});

const EvaluationFormType = new GraphQLObjectType({
  name: "EvaluationForm",
  fields: () => ({
    id: nnId,
    name: nnStr,
    description: str,
    is_default: { type: nn(GraphQLBoolean) },
    archived_at: date("archived_at"),
    criteria: { type: list(EvaluationFormCriterionType), resolve: (f) => f.orderedCriteria() },
    jobs_count: { type: nn(GraphQLInt), description: "Jobs that picked this form", resolve: (f) => JobVacancy.count({ where: { evaluation_form_id: f.id } }) },
    created_by: userById("created_by"),
    createdAt: stamp("createdAt"),
    updatedAt: stamp("updatedAt"),
  }),
});

const EvaluationCriterionInput = new GraphQLInputObjectType({
  name: "EvaluationCriterionInput",
  fields: { title: nnStr, guidance: str, weight: { type: nn(GraphQLInt), description: "Percent; a form's weights add up to 100" } },
});

const EvaluationCriterionScoreType = new GraphQLObjectType({
  name: "EvaluationCriterionScore",
  fields: { criterion_id: nnId, title: nnStr, guidance: str, weight: { type: nn(GraphQLInt) }, score: { type: GraphQLInt, description: "1–5; null until scored" } },
});

const EvaluationScoreInput = new GraphQLInputObjectType({
  name: "EvaluationScoreInput",
  fields: { criterion_id: nnId, score: { type: GraphQLInt, description: "1–5, or null to clear" } },
});

const JobApplicationEvaluationType = new GraphQLObjectType({
  name: "JobApplicationEvaluation",
  fields: () => ({
    id: nnId,
    job_application_id: nnId,
    interview_id: { ...nnId, resolve: (e) => e.job_application_interview_id },
    evaluator: userById("evaluator_id"),
    is_mine: {
      type: nn(GraphQLBoolean),
      resolve: async (e, _, context) => Number(e.evaluator_id) === Number((await context()).user.id),
    },
    form_name: nnStr,
    criteria: { type: list(EvaluationCriterionScoreType) },
    comments: str,
    recommendation: { ...str, description: "Written by the evaluator" },
    status: { ...nnStr, description: "draft | submitted" },
    score: { ...num("score"), description: "Weighted score in percent; null until submitted" },
    submitted_at: date("submitted_at"),
    updatedAt: stamp("updatedAt"),
  }),
});

const EvaluationCriterionAverageType = new GraphQLObjectType({
  name: "EvaluationCriterionAverage",
  fields: { title: nnStr, weight: { type: nn(GraphQLInt) }, average: { type: nn(GraphQLFloat) }, count: { type: nn(GraphQLInt) } },
});
const EvaluationSummaryType = new GraphQLObjectType({
  name: "EvaluationSummary",
  fields: {
    count: { type: nn(GraphQLInt) },
    average_score: { type: GraphQLFloat, description: "Percent; null until one is submitted" },
    criteria: { type: list(EvaluationCriterionAverageType) },
  },
});

// ---------------------------------------------------------------------------
// Questions and answers
// ---------------------------------------------------------------------------

const TYPE_DESCRIPTION = QUESTION_TYPES.join(" | ");

const JobVacancyQuestionType = new GraphQLObjectType({
  name: "JobVacancyQuestion",
  fields: () => ({
    id: nnId,
    label: nnStr,
    help_text: str,
    type: { ...nnStr, description: TYPE_DESCRIPTION },
    options: { type: list(GraphQLString) },
    required: { type: nn(GraphQLBoolean) },
    position: { type: nn(GraphQLInt) },
    answers_count: { type: nn(GraphQLInt), resolve: (q) => JobApplicationAnswer.count({ where: { job_vacancy_question_id: q.id } }) },
  }),
});

const PublicJobVacancyQuestionType = new GraphQLObjectType({
  name: "PublicJobVacancyQuestion",
  fields: { id: nnId, label: nnStr, help_text: str, type: nnStr, options: { type: list(GraphQLString) }, required: { type: nn(GraphQLBoolean) } },
});

const JobVacancyQuestionInput = new GraphQLInputObjectType({
  name: "JobVacancyQuestionInput",
  fields: {
    id: { type: GraphQLID, description: "Set for a saved question; leave out for a new one" },
    label: nnStr,
    help_text: str,
    type: { ...nnStr, description: TYPE_DESCRIPTION },
    options: { type: new GraphQLList(nn(GraphQLString)) },
    required: { type: GraphQLBoolean },
  },
});

const JobApplicationAnswerInput = new GraphQLInputObjectType({
  name: "JobApplicationAnswerInput",
  fields: {
    question_id: nnId,
    value: { type: GraphQLString, description: "The answer; for yes_no send yes or no" },
    values: { type: new GraphQLList(nn(GraphQLString)), description: "multiple_choice: the choices picked" },
  },
});

const JobApplicationAnswerType = new GraphQLObjectType({
  name: "JobApplicationAnswer",
  fields: { id: nnId, question_id: { type: GraphQLID, resolve: (a) => a.job_vacancy_question_id }, label: nnStr, type: nnStr, text: { ...nnStr, description: "The answer as text", resolve: (a) => answerText(a) } },
});

// ---------------------------------------------------------------------------
// Job openings
// ---------------------------------------------------------------------------

const ApplicationStageCountType = new GraphQLObjectType({
  name: "JobApplicationStageCountType",
  fields: { stage: nnStr, count: { type: nn(GraphQLInt) } },
});

const JobVacancyPanelNoticeType = new GraphQLObjectType({
  name: "JobVacancyPanelNotice",
  fields: () => ({
    id: nnId,
    session_date: { ...nnStr, description: "YYYY-MM-DD" },
    start_time: { ...nnStr, description: "HH:MM" },
    end_time: { ...nnStr, description: "HH:MM" },
    location: str,
    note: str,
    channels: { type: list(GraphQLString) },
    recipients: usersByIds("recipient_ids"),
    candidates_count: { type: nn(GraphQLInt), resolve: (n) => (n.job_application_ids || []).length },
    sent_by: userById("sent_by"),
    createdAt: stamp("createdAt"),
  }),
});

const PanelSessionInterviewType = new GraphQLObjectType({
  name: "PanelSessionInterview",
  fields: {
    id: { ...nnId, description: "The interview" },
    job_application_id: nnId,
    candidate_name: { ...nnStr, resolve: (i) => `${i.JobApplication.first_name} ${i.JobApplication.last_name}` },
    scheduled_at: { ...date("scheduled_at"), type: nn(GraphQLString) },
    duration_minutes: { type: nn(GraphQLInt) },
    mode: nnStr,
  },
});

// What HR wants AI screening to check a CV for (helpers/aiScreening.js)
const ScreeningRequirementType = new GraphQLObjectType({
  name: "ScreeningRequirementType",
  fields: { text: nnStr, must_have: { type: nn(GraphQLBoolean) } },
});

const ScreeningRequirementInput = new GraphQLInputObjectType({
  name: "ScreeningRequirementInput",
  fields: { text: nnStr, must_have: { type: GraphQLBoolean } },
});

const JobVacancyType = new GraphQLObjectType({
  name: "JobVacancyType",
  fields: () => ({
    id: nnId,
    title: nnStr,
    slug: nnStr,
    department: { type: HiringDepartmentType, resolve: (v) => (v.department_id ? Department.findByPk(v.department_id) : null) },
    hiring_manager: userById("hiring_manager_id"),
    created_by: userById("created_by"),
    employment_type: nnStr,
    workplace_type: nnStr,
    location: str,
    summary: str,
    description: str,
    responsibilities: str,
    benefits: str,
    openings: { type: nn(GraphQLInt) },
    salary_min: num("salary_min"),
    salary_max: num("salary_max"),
    salary_currency: nnStr,
    show_salary: { type: nn(GraphQLBoolean) },
    closing_date: str,
    status: nnStr,
    is_open: { type: nn(GraphQLBoolean), description: "Published and not past its closing date", resolve: (v) => v.isOpen() },
    share_url: { ...str, description: "Public link. Only once published", resolve: (v) => (v.status === "draft" ? null : v.shareUrl()) },
    linkedin_share_url: { ...str, resolve: (v) => (v.status === "draft" ? null : v.linkedinShareUrl()) },
    applications_count: {
      type: GraphQLInt,
      description: "HR: every application. Panel members: the candidates they can see. Null for everyone else",
      async resolve(v, _, context) {
        const { user, isHR } = await who(context);
        if (isHR) return JobApplication.count({ where: { job_vacancy_id: v.id } });
        if (v.isPanelMember(user.id)) return JobApplication.count({ where: { job_vacancy_id: v.id, stage: { [Op.in]: PANEL_STAGES } } });
        return null;
      },
    },
    applications_by_stage: {
      type: new GraphQLList(ApplicationStageCountType),
      description: "Applications per stage, every stage included. HR only",
      async resolve(v, _, context) {
        if (!(await who(context)).isHR) return null;
        const rows = await JobApplication.count({ where: { job_vacancy_id: v.id }, group: ["stage"] });
        const counts = Object.fromEntries(rows.map((r) => [r.stage, Number(r.count)]));
        return JobApplication.STAGES.map((stage) => ({ stage, count: counts[stage] || 0 }));
      },
    },
    questions: { type: list(JobVacancyQuestionType), description: "Extra questions on the apply form, in order", resolve: (v) => activeQuestions(v.id) },
    evaluation_form_id: { type: GraphQLID, description: "The job's own evaluation form; null means it uses the default" },
    evaluation_form: {
      type: EvaluationFormType,
      description: "The form this job's evaluations use: its own, else the default",
      resolve: (v) => require("../../helpers/evaluation").formForVacancy(v),
    },
    hired_count: {
      type: GraphQLInt,
      description: "Candidates hired, for Filled X of Y. HR and the job's panel members (a count only)",
      async resolve(v, _, context) {
        const { user, isHR } = await who(context);
        if (!isHR && !v.isPanelMember(user.id)) return null;
        return JobApplication.count({ where: { job_vacancy_id: v.id, stage: "hired" } });
      },
    },
    panel_member_ids: { type: list(GraphQLID), resolve: (v) => v.panel_member_ids || [] },
    panel_members: usersByIds("panel_member_ids"),
    is_panel_member: { type: nn(GraphQLBoolean), resolve: async (v, _, context) => v.isPanelMember((await context()).user.id) },
    panel_notices: {
      type: new GraphQLList(nn(JobVacancyPanelNoticeType)),
      description: "Notices sent to the panel, newest first. HR only",
      async resolve(v, _, context) {
        if (!(await who(context)).isHR) return null;
        return JobVacancyPanelNotice.findAll({ where: { job_vacancy_id: v.id }, order: [["createdAt", "DESC"], ["id", "DESC"]] });
      },
    },
    panel_session_interviews: {
      type: list(PanelSessionInterviewType),
      description: "Scheduled interviews on a day, for a panel notice. HR only",
      args: { date: { type: nn(GraphQLString) } },
      async resolve(v, { date: day }, context) {
        const { ctx, isHR } = await who(context);
        if (!isHR) throw new Error("Only HR can see interview sessions");
        return sessionInterviews(v.id, day, ctx.company.timezone || "Africa/Accra");
      },
    },
    screening_requirements: {
      type: list(ScreeningRequirementType),
      description: "What AI screening checks CVs for. Empty until HR adds them or the first check writes them from the description. HR only",
      resolve: async (v, _, context) => ((await who(context)).isHR ? v.screening_requirements ?? [] : []),
    },
    screening_requirements_by_ai: {
      type: nn(GraphQLBoolean),
      description: "The first AI check wrote the requirements from the job description (HR hasn't edited them)",
      resolve: (v) => !!v.screening_requirements_by_ai,
    },
    published_at: date("published_at"),
    closed_at: date("closed_at"),
    createdAt: stamp("createdAt"),
    updatedAt: stamp("updatedAt"),
  }),
});

const PaginatedJobVacancyType = new GraphQLObjectType({
  name: "PaginatedJobVacancyType",
  fields: { total: { type: nn(GraphQLInt) }, vacancies: { type: list(JobVacancyType) } },
});

// The careers page's view of an opening: nothing internal
const PublicJobVacancyType = new GraphQLObjectType({
  name: "PublicJobVacancyType",
  fields: () => ({
    slug: nnStr,
    title: nnStr,
    questions: { type: list(PublicJobVacancyQuestionType), resolve: (v) => activeQuestions(v.id) },
    department: { type: GraphQLString, resolve: async (v) => (v.department_id ? (await Department.findByPk(v.department_id))?.name ?? null : null) },
    employment_type: nnStr,
    workplace_type: nnStr,
    location: str,
    summary: str,
    description: str,
    responsibilities: str,
    benefits: str,
    openings: { type: nn(GraphQLInt) },
    // Only when the opening shows its salary
    salary_min: { type: GraphQLFloat, resolve: (v) => (v.show_salary && v.salary_min != null ? Number(v.salary_min) : null) },
    salary_max: { type: GraphQLFloat, resolve: (v) => (v.show_salary && v.salary_max != null ? Number(v.salary_max) : null) },
    salary_currency: { type: GraphQLString, resolve: (v) => (v.show_salary ? v.salary_currency : null) },
    closing_date: str,
    published_at: date("published_at"),
    share_url: { ...nnStr, resolve: (v) => v.shareUrl() },
    linkedin_share_url: { ...nnStr, resolve: (v) => v.linkedinShareUrl() },
    company: { type: require("./company").PublicCompanyType, resolve: (v) => models.Company.findByPk(v.company_id) },
    ai_screening_notice: {
      type: nn(GraphQLBoolean),
      description: "The company uses AI screening: the form should say AI may help review applications",
      resolve: async (v) => require("../../helpers/aiScreening").isOn(await models.Company.findByPk(v.company_id)),
    },
  }),
});

const PaginatedPublicJobVacancyType = new GraphQLObjectType({
  name: "PaginatedPublicJobVacancyType",
  fields: { total: { type: nn(GraphQLInt) }, vacancies: { type: list(PublicJobVacancyType) } },
});

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

const JobApplicationNoteType = new GraphQLObjectType({
  name: "JobApplicationNoteType",
  fields: { id: nnId, body: nnStr, author: userById("author_id"), createdAt: stamp("createdAt"), updatedAt: stamp("updatedAt") },
});

const JobApplicationStageHistoryType = new GraphQLObjectType({
  name: "JobApplicationStageHistoryType",
  fields: { id: nnId, from_stage: str, to_stage: nnStr, changed_by: userById("changed_by"), createdAt: stamp("createdAt") },
});

const JobApplicationInterviewType = new GraphQLObjectType({
  name: "JobApplicationInterviewType",
  fields: () => ({
    id: nnId,
    scheduled_at: { ...date("scheduled_at"), type: nn(GraphQLString) },
    ends_at: {
      type: nn(GraphQLString),
      resolve: (i) => new Date(i.scheduled_at.getTime() + i.duration_minutes * 60000).toISOString(),
    },
    duration_minutes: { type: nn(GraphQLInt) },
    mode: { ...nnStr, description: "in_person | phone | video" },
    location: str,
    instructions: str,
    interviewers: usersByIds("interviewer_ids"),
    interviewer_ids: { type: list(GraphQLID), resolve: (i) => i.interviewer_ids || [] },
    status: { ...nnStr, description: "scheduled | completed | cancelled" },
    evaluations: {
      type: list(JobApplicationEvaluationType),
      async resolve(i, _, context) {
        return JobApplicationEvaluation.findAll({
          where: { job_application_interview_id: i.id, ...(await visibleEvaluations(context)) },
          order: [["submitted_at", "ASC"], ["id", "ASC"]],
        });
      },
    },
    my_evaluation: {
      type: JobApplicationEvaluationType,
      async resolve(i, _, context) {
        return JobApplicationEvaluation.findOne({ where: { job_application_interview_id: i.id, evaluator_id: Number((await context()).user.id) } });
      },
    },
    feedback: str,
    outcome: { ...str, description: "passed | failed | undecided" },
    scheduled_by: userById("scheduled_by"),
    completed_by: userById("completed_by"),
    completed_at: date("completed_at"),
    createdAt: stamp("createdAt"),
    updatedAt: stamp("updatedAt"),
  }),
});

const JobApplicationOfferType = new GraphQLObjectType({
  name: "JobApplicationOfferType",
  fields: {
    id: nnId,
    salary_amount: { ...num("salary_amount"), type: nn(GraphQLFloat) },
    salary_currency: nnStr,
    start_date: nnStr,
    message: str,
    letter_file_name: fileField("letter_file_id", "original_name"),
    letter_file_type: fileField("letter_file_id", "content_type"),
    status: { ...nnStr, description: "draft | sent | accepted | declined | withdrawn" },
    sent_at: date("sent_at"),
    responded_at: date("responded_at"),
    created_by: userById("created_by"),
    updatedAt: stamp("updatedAt"),
    createdAt: stamp("createdAt"),
  },
});

const OnboardingProgressType = new GraphQLObjectType({
  name: "JobApplicationOnboardingProgress",
  fields: { total: { type: nn(GraphQLInt) }, done: { type: nn(GraphQLInt) }, percent: { type: nn(GraphQLInt) } },
});
const JobApplicationOnboardingType = new GraphQLObjectType({
  name: "JobApplicationOnboarding",
  fields: {
    id: nnId,
    status: nnStr,
    start_date: nnStr,
    progress: {
      type: nn(OnboardingProgressType),
      async resolve(o) {
        const total = await OnboardingTask.count({ where: { onboarding_id: o.id } });
        const done = await OnboardingTask.count({ where: { onboarding_id: o.id, done_at: { [Op.ne]: null } } });
        return { total, done, percent: total ? Math.round((done / total) * 100) : 0 };
      },
    },
  },
});

// An AI check of a candidate's CV (helpers/aiScreening.js)
const ScreeningResultType = new GraphQLObjectType({
  name: "ScreeningResultType",
  fields: {
    requirement: nnStr,
    must_have: { type: nn(GraphQLBoolean) },
    met: { ...nnStr, description: "yes | partly | no | unclear" },
    evidence: nnStr,
  },
});

const JobApplicationScreeningType = new GraphQLObjectType({
  name: "JobApplicationScreeningType",
  fields: () => ({
    id: nnId,
    status: { ...nnStr, description: JobApplicationScreening.STATUSES.join(" | ") },
    score: { type: GraphQLInt, description: "0–100 match with the job. Only when done" },
    summary: str,
    requirements: { type: list(ScreeningResultType), resolve: (s) => s.requirements ?? [] },
    strengths: { type: list(GraphQLString), resolve: (s) => s.strengths ?? [] },
    gaps: { type: list(GraphQLString), resolve: (s) => s.gaps ?? [] },
    cv_readable: { type: GraphQLBoolean },
    error: { ...str, description: "Why it failed or is paused, for HR" },
    requested_by: { ...userById("requested_by"), description: "Who pressed Re-check. Null when it ran by itself" },
    createdAt: stamp("createdAt"),
    finished_at: date("finished_at"),
  }),
});

const AiScreeningSettingsType = new GraphQLObjectType({
  name: "AiScreeningSettingsType",
  fields: {
    available: { type: nn(GraphQLBoolean), description: "This server can run AI screening (a Claude key is set up). When false, it is off for everyone" },
    enabled: { type: nn(GraphQLBoolean), description: "On for this company (needs available)" },
    consent_at: { ...date("consent_at"), description: "When the terms were agreed" },
    consent_by: userById("consent_by"),
    monthly_limit: { type: nn(GraphQLInt), description: "AI checks included each calendar month" },
    used_this_month: { type: nn(GraphQLInt) },
    model: nnStr,
  },
});

const hrOnly = (fn, fallback = null) => async (a, args, context) => ((await who(context)).isHR ? fn(a, args, context) : fallback);

const JobApplicationType = new GraphQLObjectType({
  name: "JobApplicationType",
  fields: () => ({
    id: nnId,
    vacancy: { type: nn(JobVacancyType), resolve: (a) => a.JobVacancy ?? Vacancy.findByPk(a.job_vacancy_id) },
    first_name: nnStr,
    last_name: nnStr,
    full_name: { ...nnStr, resolve: (a) => a.fullName() },
    email: nnStr,
    phone: nnStr,
    linkedin_url: str,
    portfolio_url: str,
    cv_file_name: { ...fileField("cv_file_id", "original_name"), type: nn(GraphQLString) },
    cv_file_type: { ...fileField("cv_file_id", "content_type"), type: nn(GraphQLString) },
    cover_letter_file_name: fileField("cover_letter_file_id", "original_name"),
    cover_letter_file_type: fileField("cover_letter_file_id", "content_type"),
    source: { ...nnStr, description: JobApplication.SOURCES.join(" | ") },
    stage: nnStr,
    stage_changed_at: date("stage_changed_at"),
    stage_changed_by: userById("stage_changed_by"),
    history: {
      type: list(JobApplicationStageHistoryType),
      description: "Every stage change, oldest first",
      resolve: (a) => JobApplicationStageHistory.findAll({ where: { job_application_id: a.id }, order: [["createdAt", "ASC"], ["id", "ASC"]] }),
    },
    offers: {
      type: list(JobApplicationOfferType),
      description: "Every offer, newest first. Empty for panel members: offers are HR's",
      resolve: hrOnly((a) => JobApplicationOffer.findAll({ where: { job_application_id: a.id }, order: [["createdAt", "DESC"], ["id", "DESC"]] }), []),
    },
    interviews: {
      type: list(JobApplicationInterviewType),
      description: "Every interview, earliest first, cancelled ones included",
      resolve: (a) => JobApplicationInterview.findAll({ where: { job_application_id: a.id }, order: [["scheduled_at", "ASC"], ["id", "ASC"]] }),
    },
    open_to_other_roles: { type: nn(GraphQLBoolean), description: "Agreed to be considered for other suitable roles" },
    source_application: {
      type: JobApplicationType,
      description: "For a copied application: the one it was copied from. HR only",
      resolve: hrOnly((a) => (a.source_application_id ? JobApplication.findByPk(a.source_application_id) : null)),
    },
    onboarding: {
      type: JobApplicationOnboardingType,
      description: "The onboarding started from this application, if any. HR only",
      resolve: hrOnly((a) => Onboarding.findOne({ where: { job_application_id: a.id } })),
    },
    other_applications: {
      type: list(JobApplicationType),
      description: "The same candidate's applications for other jobs (by email), newest first. HR only",
      resolve: hrOnly((a) => JobApplication.findAll({ where: { email: a.email, id: { [Op.ne]: a.id } }, order: [["createdAt", "DESC"]] }), []),
    },
    screening: {
      type: JobApplicationScreeningType,
      description: "The newest AI screening, if any. HR only",
      resolve: hrOnly((a) => a._screening ?? aiScreening.latest(a.id)),
    },
    answers: {
      type: list(JobApplicationAnswerType),
      resolve: (a) => JobApplicationAnswer.findAll({ where: { job_application_id: a.id }, order: [["position", "ASC"], ["id", "ASC"]] }),
    },
    evaluations: {
      type: list(JobApplicationEvaluationType),
      description: "HR: everyone's submitted ones plus their own drafts; panel members only their own",
      async resolve(a, _, context) {
        return JobApplicationEvaluation.findAll({
          where: { job_application_id: a.id, ...(await visibleEvaluations(context)) },
          order: [["updatedAt", "DESC"], ["id", "DESC"]],
        });
      },
    },
    evaluation_summary: {
      type: EvaluationSummaryType,
      description: "Submitted evaluations combined. HR only",
      resolve: hrOnly(async (a) => summarise(await JobApplicationEvaluation.findAll({ where: { job_application_id: a.id, status: "submitted" } }))),
    },
    average_score: {
      type: GraphQLFloat,
      description: "Average weighted score of submitted evaluations, in percent. HR only",
      resolve: hrOnly(async (a) => {
        const rows = await JobApplicationEvaluation.findAll({ where: { job_application_id: a.id, status: "submitted" }, attributes: ["score"] });
        if (!rows.length) return null;
        return Math.round((rows.reduce((sum, r) => sum + Number(r.score), 0) / rows.length) * 10) / 10;
      }),
    },
    evaluations_count: {
      type: GraphQLInt,
      description: "Submitted evaluations. HR only",
      resolve: hrOnly((a) => JobApplicationEvaluation.count({ where: { job_application_id: a.id, status: "submitted" } })),
    },
    notes: {
      type: list(JobApplicationNoteType),
      resolve: (a) => JobApplicationNote.findAll({ where: { job_application_id: a.id }, order: [["createdAt", "ASC"], ["id", "ASC"]] }),
    },
    createdAt: stamp("createdAt"),
    updatedAt: stamp("updatedAt"),
  }),
});

const PaginatedJobApplicationType = new GraphQLObjectType({
  name: "PaginatedJobApplicationType",
  fields: { total: { type: nn(GraphQLInt) }, applications: { type: list(JobApplicationType) } },
});

const JobApplicationStageCountsType = new GraphQLObjectType({
  name: "JobApplicationStageCountsType",
  fields: { total: { type: nn(GraphQLInt) }, stages: { type: list(ApplicationStageCountType) } },
});

const JobApplicationFileType = new GraphQLObjectType({
  name: "JobApplicationFile",
  fields: {
    name: nnStr,
    type: { ...nnStr, description: "MIME type" },
    size: { type: nn(GraphQLInt), description: "Bytes" },
    data: { ...nnStr, description: "Base64 contents" },
  },
});

const JobVacancyEvaluationsType = new GraphQLObjectType({
  name: "JobVacancyEvaluationRow",
  fields: {
    application: { type: nn(JobApplicationType) },
    summary: { type: nn(EvaluationSummaryType) },
    evaluations: { type: list(JobApplicationEvaluationType) },
  },
});

const ApplyResultType = new GraphQLObjectType({
  name: "JobApplicationSubmitResultType",
  fields: { success: { type: nn(GraphQLBoolean) }, message: nnStr },
});

const BulkSkippedType = new GraphQLObjectType({
  name: "BulkJobApplicationSkippedType",
  fields: { id: nnId, reason: nnStr },
});
const BulkResultType = new GraphQLObjectType({
  name: "BulkJobApplicationStageResultType",
  fields: { updated: { type: list(JobApplicationType) }, skipped: { type: list(BulkSkippedType) } },
});

// The fields createJobVacancy and updateJobVacancy take (yep's names)
const VACANCY_ARGS = {
  unit_id: { type: GraphQLID, description: "Department id" },
  hiring_manager_id: { type: GraphQLID },
  employment_type: { type: GraphQLString, description: "full_time | part_time | contract | internship | temporary" },
  workplace_type: { type: GraphQLString, description: "on_site | hybrid | remote" },
  location: { type: GraphQLString },
  summary: { type: GraphQLString, description: "Short teaser for listings" },
  description: { type: GraphQLString, description: "Full job description" },
  responsibilities: { type: GraphQLString },
  benefits: { type: GraphQLString },
  openings: { type: GraphQLInt },
  salary_min: { type: GraphQLFloat },
  salary_max: { type: GraphQLFloat },
  salary_currency: { type: GraphQLString, description: "ISO code; defaults to the company's currency" },
  show_salary: { type: GraphQLBoolean },
  closing_date: { type: GraphQLString, description: "YYYY-MM-DD" },
  evaluation_form_id: { type: GraphQLID, description: "Interview evaluation form; null or left out uses the default form" },
  panel_member_ids: {
    type: new GraphQLList(nn(GraphQLID)),
    description: "Interview panel (people's ids, up to 10). Optional: usually set later, when interviews start",
  },
};

// Filters jobApplications and jobApplicationStageCounts share
const APPLICATION_FILTERS = {
  job_vacancy_id: { type: GraphQLID },
  unit_id: { type: GraphQLID, description: "Department. Matches applications for vacancies in this department" },
  applied_from: { type: GraphQLString, description: "Applied on or after this date, e.g. 2026-01-31 (UTC)" },
  applied_to: { type: GraphQLString, description: "Applied on or before this date, e.g. 2026-01-31 (UTC)" },
  search: { type: GraphQLString, description: "Matches the applicant's name or email" },
};

module.exports = {
  VACANCY_ARGS,
  APPLICATION_FILTERS,
  HiringPersonType,
  EvaluationOptionsType,
  EvaluationFormType,
  EvaluationCriterionInput,
  EvaluationScoreInput,
  JobApplicationEvaluationType,
  EvaluationSummaryType,
  JobVacancyQuestionType,
  JobVacancyQuestionInput,
  JobApplicationAnswerInput,
  JobVacancyType,
  PaginatedJobVacancyType,
  PublicJobVacancyType,
  PaginatedPublicJobVacancyType,
  JobVacancyPanelNoticeType,
  JobApplicationNoteType,
  JobApplicationInterviewType,
  JobApplicationOfferType,
  JobApplicationType,
  PaginatedJobApplicationType,
  JobApplicationStageCountsType,
  JobApplicationFileType,
  JobVacancyEvaluationsType,
  ApplyResultType,
  BulkResultType,
  ScreeningRequirementInput,
  JobApplicationScreeningType,
  AiScreeningSettingsType,
};
