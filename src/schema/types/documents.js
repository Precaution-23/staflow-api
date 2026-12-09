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
const moment = require("moment");
const { models } = require("../../../database/models");
const { UserType, DepartmentType } = require("./people");
const { fileUrl } = require("../../helpers/files");
const d = require("../../helpers/documents");

const { User, File, Department, CompanyDocumentDepartment, CompanyDocumentVersion, DocumentAcknowledgement } = models;

const str = { type: GraphQLString };
const nnStr = { type: new GraphQLNonNull(GraphQLString) };
const nnBool = { type: new GraphQLNonNull(GraphQLBoolean) };
const nnId = { type: new GraphQLNonNull(GraphQLID) };
const nnInt = { type: new GraphQLNonNull(GraphQLInt) };
const list = (t) => new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(t)));
const iso = (field) => ({ type: GraphQLString, resolve: (r) => r[field]?.toISOString() ?? null });
const person = (field) => ({ type: UserType, resolve: (r) => (r[field] ? User.findByPk(r[field]) : null) });

// The stored file behind a document. Whoever got the document can open it:
// every query and mutation checks that before returning one.
const fileOf = (r) => r.file ?? (r.file = File.findByPk(r.file_id));
const fileFields = {
  file_name: { ...nnStr, resolve: async (r) => (await fileOf(r))?.original_name ?? "" },
  file_type: { ...nnStr, description: "Its MIME type", resolve: async (r) => (await fileOf(r))?.content_type ?? "" },
  file_size: { ...nnInt, description: "Bytes", resolve: async (r) => (await fileOf(r))?.size ?? 0 },
  url: { type: GraphQLString, description: "A link that works for 15 minutes", resolve: async (r) => fileUrl(await fileOf(r)) },
};

const manages = async (context) => (await context()).can("documents.manage");
const countOf = (model, field) => ({ ...nnInt, resolve: (r) => models[model].count({ where: { [field]: r.id } }) });

const FolderType = new GraphQLObjectType({
  name: "DocumentFolder",
  fields: () => ({
    id: nnId,
    name: nnStr,
    position: nnInt,
    document_count: countOf("CompanyDocument", "folder_id"),
  }),
});

const CategoryType = new GraphQLObjectType({
  name: "DocumentCategory",
  fields: () => ({
    id: nnId,
    name: nnStr,
    description: str,
    hr_only: { ...nnBool, description: "The person can't see these documents" },
    employee_upload: { ...nnBool, description: "People can add their own" },
    position: nnInt,
    document_count: countOf("PersonalDocument", "category_id"),
  }),
});

const VersionType = new GraphQLObjectType({
  name: "CompanyDocumentVersion",
  fields: () => ({
    id: nnId,
    version: nnInt,
    note: str,
    uploaded_by: person("uploaded_by"),
    createdAt: iso("createdAt"),
    ...fileFields,
  }),
});

const ReadSummaryType = new GraphQLObjectType({
  name: "DocumentReadSummary",
  fields: () => ({
    total: { ...nnInt, description: "People it's shared with" },
    confirmed: nnInt,
  }),
});

const ReadStatusType = new GraphQLObjectType({
  name: "DocumentReadStatus",
  fields: () => ({
    user: { type: new GraphQLNonNull(UserType) },
    confirmed_at: iso("confirmed_at"),
  }),
});

const CompanyDocumentType = new GraphQLObjectType({
  name: "CompanyDocument",
  fields: () => ({
    id: nnId,
    title: nnStr,
    description: str,
    folder: { type: FolderType, resolve: (r) => (r.folder_id ? models.DocumentFolder.findByPk(r.folder_id) : null) },
    version: nnInt,
    shared_with: { ...nnStr, description: "everyone or departments" },
    departments: {
      type: list(DepartmentType),
      description: "Who it's shared with, when shared_with is departments (their sub-departments too)",
      async resolve(r) {
        const rows = await CompanyDocumentDepartment.findAll({ where: { document_id: r.id } });
        return rows.length ? Department.findAll({ where: { id: rows.map((x) => x.department_id) }, order: [["name", "ASC"]] }) : [];
      },
    },
    must_read: { ...nnBool, description: "People are asked to confirm they've read it" },
    ack_version: { ...nnInt, description: "The version people must confirm" },
    reminded_at: iso("reminded_at"),
    created_by: person("created_by"),
    updated_by: person("updated_by"),
    createdAt: iso("createdAt"),
    updatedAt: iso("updatedAt"),
    ...fileFields,
    my_confirmed_at: {
      type: GraphQLString,
      description: "When you confirmed reading the version that counts; null if you haven't",
      async resolve(r, _, context) {
        const ctx = await context();
        const row = await DocumentAcknowledgement.findOne({
          where: { document_id: r.id, user_id: ctx.user.id },
          order: [["version", "DESC"]],
        });
        return row && row.version >= r.ack_version ? row.createdAt.toISOString() : null;
      },
    },
    needs_my_confirmation: {
      ...nnBool,
      description: "Must read, shared with you, and you haven't confirmed it",
      async resolve(r, _, context) {
        if (!r.must_read) return false;
        const ctx = await context();
        const row = await DocumentAcknowledgement.findOne({
          where: { document_id: r.id, user_id: ctx.user.id },
          order: [["version", "DESC"]],
        });
        if (row && row.version >= r.ack_version) return false;
        return d.isSharedWith(ctx.user.id, r);
      },
    },
    read_summary: {
      type: ReadSummaryType,
      description: "Must-read documents, for documents.manage: how many have confirmed",
      async resolve(r, _, context) {
        if (!r.must_read || !(await manages(context))) return null;
        const status = await d.readStatus(r);
        return { total: status.length, confirmed: status.filter((s) => s.confirmed_at).length };
      },
    },
    versions: {
      type: list(VersionType),
      description: "Every version, newest first (documents.manage; others get only the current one)",
      async resolve(r, _, context) {
        const where = { document_id: r.id, ...((await manages(context)) ? {} : { version: r.version }) };
        return CompanyDocumentVersion.findAll({ where, order: [["version", "DESC"]] });
      },
    },
  }),
});

const PersonalDocumentType = new GraphQLObjectType({
  name: "PersonalDocument",
  fields: () => ({
    id: nnId,
    user: { type: new GraphQLNonNull(UserType), resolve: (r) => r.user ?? User.findByPk(r.user_id) },
    category: { type: CategoryType, resolve: (r) => (r.category_id ? r.category ?? models.DocumentCategory.findByPk(r.category_id) : null) },
    title: nnStr,
    notes: str,
    expires_on: str,
    expiry: {
      type: GraphQLString,
      description: "expired, soon (within 30 days) or null",
      async resolve(r, _, context) {
        if (!r.expires_on) return null;
        const today = d.todayIn((await context()).company);
        if (r.expires_on < today) return "expired";
        return moment(r.expires_on).diff(moment(today), "days") <= 30 ? "soon" : null;
      },
    },
    uploaded_by: person("uploaded_by"),
    createdAt: iso("createdAt"),
    ...fileFields,
    can_edit: {
      ...nnBool,
      async resolve(r, _, context) {
        const category = r.category_id ? r.category ?? (await models.DocumentCategory.findByPk(r.category_id)) : null;
        return d.canEditPersonal(await context(), r, category);
      },
    },
  }),
});

const TimeOffDocumentType = new GraphQLObjectType({
  name: "TimeOffDocument",
  description: "A document attached to a time off request",
  fields: () => ({
    id: { ...nnId, description: "The request's id" },
    type_name: { ...nnStr, resolve: (r) => r.type?.name ?? "Time off" },
    start_date: nnStr,
    end_date: nnStr,
    status: nnStr,
    file_name: { ...nnStr, resolve: (r) => r.document?.original_name ?? "" },
    file_type: { ...nnStr, resolve: (r) => r.document?.content_type ?? "" },
    file_size: { ...nnInt, resolve: (r) => r.document?.size ?? 0 },
    url: { type: GraphQLString, resolve: (r) => fileUrl(r.document) },
    createdAt: iso("createdAt"),
  }),
});

const PersonalDocumentsType = new GraphQLObjectType({
  name: "PersonalDocuments",
  fields: () => ({
    documents: { type: list(PersonalDocumentType) },
    upload_categories: { type: list(CategoryType), description: "The categories you can add to for this person" },
    can_upload: nnBool,
    time_off: { type: list(TimeOffDocumentType), description: "Documents attached to their time off requests" },
  }),
});

const StorageUseType = new GraphQLObjectType({
  name: "StorageUse",
  fields: () => ({
    area: { ...nnStr, description: "What the files are for, e.g. company_document" },
    bytes: { type: new GraphQLNonNull(GraphQLFloat) },
    files: nnInt,
  }),
});

const CompanyDocumentInput = new GraphQLInputObjectType({
  name: "CompanyDocumentInput",
  fields: () => ({
    title: str,
    description: str,
    folder_id: { type: GraphQLID, description: "Null or empty: not in a folder" },
    file_id: { type: GraphQLID, description: "Creating only: a ready upload in the company_document area" },
    shared_with: { type: GraphQLString, description: "everyone or departments" },
    department_ids: { type: new GraphQLList(new GraphQLNonNull(GraphQLID)) },
    must_read: { type: GraphQLBoolean },
  }),
});

const PersonalDocumentInput = new GraphQLInputObjectType({
  name: "PersonalDocumentInput",
  fields: () => ({
    user_id: { type: GraphQLID, description: "Creating only; leave out for your own" },
    category_id: { type: GraphQLID },
    title: str,
    notes: str,
    expires_on: { type: GraphQLString, description: "YYYY-MM-DD, or empty for none" },
    file_id: { type: GraphQLID, description: "Creating only: a ready upload in the document area, for this person" },
  }),
});

const CategoryInput = new GraphQLInputObjectType({
  name: "DocumentCategoryInput",
  fields: () => ({
    name: str,
    description: str,
    hr_only: { type: GraphQLBoolean },
    employee_upload: { type: GraphQLBoolean },
  }),
});

module.exports = {
  FolderType,
  CategoryType,
  VersionType,
  ReadStatusType,
  CompanyDocumentType,
  PersonalDocumentType,
  PersonalDocumentsType,
  StorageUseType,
  CompanyDocumentInput,
  PersonalDocumentInput,
  CategoryInput,
};
