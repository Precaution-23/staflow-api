const { GraphQLObjectType, GraphQLInputObjectType, GraphQLNonNull, GraphQLID, GraphQLInt, GraphQLFloat, GraphQLString, GraphQLBoolean, GraphQLList } = require("graphql");
const { models } = require("../../../database/models");
const { UserType, DepartmentType } = require("./people");
const surveys = require("../../helpers/surveys");

const { User, Department, SurveyResponse } = models;

// Surveys

const nn = (type) => new GraphQLNonNull(type);
const list = (type) => nn(new GraphQLList(nn(type)));
const iso = (field) => ({ type: GraphQLString, resolve: (r) => (r[field] ? new Date(r[field]).toISOString() : null) });
const hrOnly = (type, resolve) => ({
  type,
  async resolve(s, _, context) {
    const ctx = await context();
    return surveys.manages(ctx) ? resolve(s) : null;
  },
});

const SurveyQuestionType = new GraphQLObjectType({
  name: "SurveyQuestion",
  fields: {
    id: { type: nn(GraphQLID) },
    type: { type: nn(GraphQLString), description: surveys.TYPES.join(" | ") },
    label: { type: nn(GraphQLString) },
    options: { type: list(GraphQLString), description: "For single_choice and multiple_choice" },
    required: { type: nn(GraphQLBoolean) },
  },
});

const SurveyType = new GraphQLObjectType({
  name: "Survey",
  fields: {
    id: { type: nn(GraphQLID) },
    title: { type: nn(GraphQLString) },
    description: { type: GraphQLString },
    status: { type: nn(GraphQLString), description: "draft | open | closed" },
    anonymous: { type: nn(GraphQLBoolean) },
    audience: { type: nn(GraphQLString), description: "everyone | departments" },
    departments: {
      type: list(DepartmentType),
      resolve: (s) => (s.department_ids?.length ? Department.findAll({ where: { id: s.department_ids }, order: [["name", "ASC"]] }) : []),
    },
    closes_on: { type: GraphQLString, description: "YYYY-MM-DD" },
    opened_at: iso("opened_at"),
    closed_at: iso("closed_at"),
    updatedAt: iso("updatedAt"),
    created_by: { type: UserType, resolve: (s) => (s.created_by ? User.findByPk(s.created_by) : null) },
    questions: { type: list(SurveyQuestionType), resolve: (s) => surveys.questionsOf(s.id) },
    question_count: { type: nn(GraphQLInt), resolve: async (s) => (await surveys.questionsOf(s.id)).length },
    responded: {
      type: nn(GraphQLBoolean),
      description: "Whether the signed-in person has answered it",
      resolve: async (s, _, context) => surveys.responded(s.id, (await context()).user.id),
    },
    response_count: hrOnly(GraphQLInt, (s) => SurveyResponse.count({ where: { survey_id: s.id } })),
    audience_count: hrOnly(GraphQLInt, async (s) => (await surveys.audienceOf(s)).length),
  },
});

const SurveyCountType = new GraphQLObjectType({
  name: "SurveyCount",
  fields: { label: { type: nn(GraphQLString) }, count: { type: nn(GraphQLInt) } },
});

const SurveyTextAnswerType = new GraphQLObjectType({
  name: "SurveyTextAnswer",
  fields: {
    text: { type: nn(GraphQLString) },
    by: { type: UserType, description: "Empty for anonymous surveys", resolve: (t) => (t.user_id ? User.findByPk(t.user_id) : null) },
  },
});

const SurveyQuestionResultType = new GraphQLObjectType({
  name: "SurveyQuestionResult",
  fields: {
    question: { type: nn(SurveyQuestionType) },
    answered: { type: nn(GraphQLInt) },
    average: { type: GraphQLFloat, description: "rating and scale" },
    score: { type: GraphQLInt, description: "scale: eNPS, from -100 to 100" },
    distribution: { type: list(SurveyCountType) },
    texts: { type: list(SurveyTextAnswerType) },
  },
});

const SurveyDepartmentType = new GraphQLObjectType({
  name: "SurveyDepartment",
  fields: { department: { type: nn(DepartmentType) }, responses: { type: nn(GraphQLInt) } },
});

const SurveyResultsType = new GraphQLObjectType({
  name: "SurveyResults",
  fields: {
    survey: { type: nn(SurveyType) },
    audience_count: { type: nn(GraphQLInt) },
    response_count: { type: nn(GraphQLInt) },
    filtered_count: { type: nn(GraphQLInt), description: "Answers in the chosen department" },
    departments: { type: list(SurveyDepartmentType), description: `Departments to break down by (for anonymous surveys, those where at least ${surveys.MIN_GROUP} answered)` },
    questions: { type: list(SurveyQuestionResultType) },
  },
});

const SurveyQuestionInput = new GraphQLInputObjectType({
  name: "SurveyQuestionInput",
  fields: {
    id: { type: GraphQLID, description: "To keep an existing question" },
    type: { type: nn(GraphQLString) },
    label: { type: nn(GraphQLString) },
    options: { type: new GraphQLList(nn(GraphQLString)) },
    required: { type: GraphQLBoolean },
  },
});

const SurveyInput = new GraphQLInputObjectType({
  name: "SurveyInput",
  fields: {
    title: { type: GraphQLString },
    description: { type: GraphQLString },
    anonymous: { type: GraphQLBoolean },
    audience: { type: GraphQLString },
    department_ids: { type: new GraphQLList(nn(GraphQLID)) },
    closes_on: { type: GraphQLString },
    questions: { type: new GraphQLList(nn(SurveyQuestionInput)), description: "Replaces the questions (drafts only)" },
  },
});

const SurveyAnswerInput = new GraphQLInputObjectType({
  name: "SurveyAnswerInput",
  fields: {
    question_id: { type: nn(GraphQLID) },
    number: { type: GraphQLInt, description: "rating (1-5) and scale (0-10)" },
    choices: { type: new GraphQLList(nn(GraphQLString)), description: "single_choice, yes_no (one), multiple_choice" },
    text: { type: GraphQLString },
  },
});

module.exports = { SurveyType, SurveyResultsType, SurveyInput, SurveyAnswerInput };
