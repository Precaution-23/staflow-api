const {
  GraphQLObjectType,
  GraphQLInputObjectType,
  GraphQLNonNull,
  GraphQLID,
  GraphQLInt,
  GraphQLFloat,
  GraphQLString,
  GraphQLBoolean,
  GraphQLList,
} = require("graphql");
const { models } = require("../../../database/models");
const { UserType } = require("./people");
const { PublicCompanyType } = require("./company");
const { fileUrl } = require("../../helpers/files");
const s = require("../../helpers/signing");

const { User, File, SigningRequest, SigningSigner, SigningField, DocumentCategory } = models;

// Document signing: PDFs sent to people to fill in and sign (ported from
// yep-api's signingTypes.js)

const nn = (type) => new GraphQLNonNull(type);
const list = (type) => nn(new GraphQLList(nn(type)));
const iso = (field) => ({ type: GraphQLString, resolve: (r) => r[field]?.toISOString() ?? null });

const roleFields = {
  key: { type: nn(GraphQLString) },
  label: { type: nn(GraphQLString), description: "e.g. Employee, Manager, HR" },
  kind: { type: nn(GraphQLString), description: s.ROLE_KINDS.join(" | ") },
};
const SigningRoleType = new GraphQLObjectType({ name: "SigningRole", fields: roleFields });
const SigningRoleInput = new GraphQLInputObjectType({ name: "SigningRoleInput", fields: roleFields });

const SigningPageType = new GraphQLObjectType({
  name: "SigningPage",
  description: "A page's size as shown on screen, in PDF points",
  fields: { width: { type: nn(GraphQLFloat) }, height: { type: nn(GraphQLFloat) } },
});

const boxFields = {
  role_key: { type: nn(GraphQLString), description: "The part that fills it in" },
  type: { type: nn(GraphQLString), description: s.FIELD_TYPES.join(" | ") },
  label: { type: GraphQLString },
  required: { type: nn(GraphQLBoolean) },
  page: { type: nn(GraphQLInt), description: "From 1" },
  x: { type: nn(GraphQLFloat), description: "Fraction of the page width, from the left" },
  y: { type: nn(GraphQLFloat), description: "Fraction of the page height, from the top" },
  width: { type: nn(GraphQLFloat) },
  height: { type: nn(GraphQLFloat) },
};

const SigningFieldInput = new GraphQLInputObjectType({
  name: "SigningFieldInput",
  fields: { ...boxFields, required: { type: GraphQLBoolean, description: "Default true" } },
});

const SigningFieldType = new GraphQLObjectType({
  name: "SigningField",
  fields: {
    id: { type: nn(GraphQLID) },
    ...boxFields,
    value: {
      type: GraphQLString,
      description: "Text for full_name and text, YYYY-MM-DD for date, true/false for checkbox, a PNG data URL for signature and initials",
    },
    signature_method: { type: GraphQLString, description: "draw | type" },
    filled_at: iso("filled_at"),
  },
});

const SigningValueInput = new GraphQLInputObjectType({
  name: "SigningValueInput",
  fields: {
    field_id: { type: nn(GraphQLID) },
    value: { type: GraphQLString },
    signature_method: { type: GraphQLString, description: "draw | type, for signature and initials" },
  },
});

const SigningOutsideInput = new GraphQLInputObjectType({
  name: "SigningOutsideInput",
  description: "Someone outside the company, who signs through a private link emailed to them",
  fields: { name: { type: nn(GraphQLString) }, email: { type: nn(GraphQLString) } },
});

const SigningSignerInput = new GraphQLInputObjectType({
  name: "SigningSignerInput",
  fields: {
    role_key: { type: nn(GraphQLString) },
    outside: {
      type: new GraphQLList(nn(SigningOutsideInput)),
      description: "An Outside part: one person, or several when it's the part that goes to many (each gets their own copy)",
    },
    user_id: { type: GraphQLID, description: "One person. Leave a Manager part empty for each employee's own manager." },
    user_ids: { type: new GraphQLList(nn(GraphQLID)), description: "The Employee part only: each person gets their own copy" },
    department_ids: {
      type: new GraphQLList(nn(GraphQLID)),
      description: "The Employee part only: everyone in these departments and the ones below them",
    },
  },
});

const sees = async (context) => (await context()).can("signing.send");

const SigningSignerType = new GraphQLObjectType({
  name: "SigningSigner",
  fields: {
    id: { type: nn(GraphQLID) },
    role_key: { type: nn(GraphQLString) },
    role_label: { type: nn(GraphQLString) },
    sign_order: { type: nn(GraphQLInt) },
    user_id: { type: GraphQLID },
    user: { type: UserType, resolve: (r) => (r.user_id ? User.findByPk(r.user_id) : null) },
    name: { type: nn(GraphQLString) },
    email: { type: GraphQLString },
    status: { type: nn(GraphQLString), description: "waiting | pending | completed | declined" },
    notified_at: iso("notified_at"),
    viewed_at: iso("viewed_at"),
    completed_at: iso("completed_at"),
    declined_at: iso("declined_at"),
    decline_reason: { type: GraphQLString },
    reminded_at: iso("reminded_at"),
    reminders_sent: { type: nn(GraphQLInt) },
    outside: { type: nn(GraphQLBoolean), description: "Outside the company: signs through a private link" },
    verified_at: { ...iso("verified_at"), description: "When they first confirmed the code emailed to them (outside only)" },
    link_expires_at: { ...iso("link_expires_at"), description: "When their private link stops working (outside only)" },
    ip: { type: GraphQLString, description: "Only for people with signing.send", resolve: async (r, _, c) => ((await sees(c)) ? r.ip : null) },
  },
});

// A link to one of a request's PDFs, for whoever can open the request
const pdfLink = (column) => async (r, _, context) => {
  const ctx = await context();
  try {
    await s.openFor(ctx, r.id);
  } catch {
    return null;
  }
  return r[column] ? fileUrl(await File.findByPk(r[column])) : null;
};

const SigningRequestType = new GraphQLObjectType({
  name: "SigningRequest",
  fields: () => ({
    id: { type: nn(GraphQLID) },
    title: { type: nn(GraphQLString) },
    message: { type: GraphQLString },
    status: { type: nn(GraphQLString), description: "template | draft | sent | completed | declined | cancelled" },
    file_name: { type: nn(GraphQLString), resolve: async (r) => (await File.findByPk(r.file_id))?.original_name ?? "" },
    file_size: { type: nn(GraphQLInt), resolve: async (r) => (await File.findByPk(r.file_id))?.size ?? 0 },
    file_url: { type: GraphQLString, description: "The original PDF; a link that works for 15 minutes", resolve: pdfLink("file_id") },
    completed_url: { type: GraphQLString, description: "The signed PDF, once completed", resolve: pdfLink("completed_file_id") },
    completed_sha256: { type: GraphQLString },
    pages: { type: list(SigningPageType) },
    roles: { type: list(SigningRoleType) },
    signing_order: { type: GraphQLString, description: `${s.SIGNING_ORDERS.join(" | ")}. Empty until chosen` },
    allow_decline: { type: nn(GraphQLBoolean) },
    category_id: { type: GraphQLID },
    category_name: {
      type: GraphQLString,
      resolve: async (r) => (r.category_id ? (await DocumentCategory.findByPk(r.category_id))?.name ?? null : null),
    },
    due_date: { type: GraphQLString, description: "YYYY-MM-DD" },
    batch_id: { type: GraphQLID },
    batch_size: {
      type: GraphQLInt,
      description: "How many copies were sent together; empty when sent on its own",
      resolve: (r) => (r.batch_id ? SigningRequest.count({ where: { batch_id: r.batch_id } }) : null),
    },
    template_id: { type: GraphQLID },
    sent_at: iso("sent_at"),
    completed_at: iso("completed_at"),
    cancelled_at: iso("cancelled_at"),
    cancel_reason: { type: GraphQLString },
    creator: { type: UserType, resolve: (r) => (r.created_by ? User.findByPk(r.created_by) : null) },
    createdAt: iso("createdAt"),
    updatedAt: iso("updatedAt"),
    signers: {
      type: list(SigningSignerType),
      resolve: (r) => SigningSigner.findAll({ where: { request_id: r.id }, order: [["sign_order", "ASC"], ["id", "ASC"]] }),
    },
    fields: {
      type: list(SigningFieldType),
      resolve: (r) => SigningField.findAll({ where: { request_id: r.id }, order: [["position", "ASC"], ["id", "ASC"]] }),
    },
    field_count: { type: nn(GraphQLInt), resolve: (r) => SigningField.count({ where: { request_id: r.id } }) },
    completed_count: {
      type: nn(GraphQLInt),
      description: "Signers who have finished their part",
      resolve: (r) => SigningSigner.count({ where: { request_id: r.id, status: "completed" } }),
    },
    signers_count: { type: nn(GraphQLInt), resolve: (r) => SigningSigner.count({ where: { request_id: r.id } }) },
    problems: {
      type: list(GraphQLString),
      description: "What's missing before a draft can be sent; empty when ready",
      async resolve(r) {
        if (!["draft", "template"].includes(r.status)) return [];
        return s.readinessProblems(r, await SigningField.findAll({ where: { request_id: r.id } }));
      },
    },
    my_signer: {
      type: SigningSignerType,
      description: "The signed-in person's part, if it was sent to them",
      async resolve(r, _, context) {
        const ctx = await context();
        return SigningSigner.findOne({ where: { request_id: r.id, user_id: ctx.user.id } });
      },
    },
  }),
});

const SigningRequestsType = new GraphQLObjectType({
  name: "SigningRequests",
  fields: {
    total: { type: nn(GraphQLInt) },
    items: { type: list(SigningRequestType) },
  },
});

const SigningStatusCountType = new GraphQLObjectType({
  name: "SigningStatusCount",
  fields: { status: { type: nn(GraphQLString) }, count: { type: nn(GraphQLInt) } },
});

const UserSignatureType = new GraphQLObjectType({
  name: "UserSignature",
  description: "Your saved signature and initials (PNG data URLs)",
  fields: { signature: { type: GraphQLString }, initials: { type: GraphQLString } },
});

// 👉 For people outside the company, on the public page their link opens

const OutsideSigningType = new GraphQLObjectType({
  name: "OutsideSigning",
  description: "What a private signing link is for, before the code is confirmed",
  fields: {
    company: { type: nn(PublicCompanyType) },
    title: { type: nn(GraphQLString) },
    name: { type: nn(GraphQLString), description: "Who the link is for" },
    email_hint: { type: nn(GraphQLString), description: "Their email, partly hidden: where the code goes" },
    state: {
      type: nn(GraphQLString),
      description:
        "open (their turn) | waiting (not their turn yet) | done (they finished, others haven't) | completed (signed copy to download) | declined | cancelled | expired",
    },
  },
});

const OutsideSigningDocumentType = new GraphQLObjectType({
  name: "OutsideSigningDocument",
  description: "The document behind a private link, once the code is confirmed",
  fields: {
    title: { type: nn(GraphQLString) },
    message: { type: GraphQLString },
    status: { type: nn(GraphQLString), description: "sent | completed | declined | cancelled" },
    due_date: { type: GraphQLString },
    allow_decline: { type: nn(GraphQLBoolean) },
    pages: { type: list(SigningPageType) },
    roles: { type: list(SigningRoleType) },
    my_role_key: { type: nn(GraphQLString) },
    my_status: { type: nn(GraphQLString), description: "waiting | pending | completed | declined" },
    name: { type: nn(GraphQLString) },
    fields: { type: list(SigningFieldType) },
    file_name: { type: nn(GraphQLString) },
    file_url: { type: GraphQLString, description: "The original PDF; a link that works for 15 minutes" },
    completed_url: { type: GraphQLString, description: "The signed PDF, once completed" },
    completed_sha256: { type: GraphQLString },
  },
});

module.exports = {
  OutsideSigningType,
  OutsideSigningDocumentType,
  SigningOutsideInput,
  SigningRoleType,
  SigningRoleInput,
  SigningPageType,
  SigningFieldType,
  SigningFieldInput,
  SigningValueInput,
  SigningSignerType,
  SigningSignerInput,
  SigningRequestType,
  SigningRequestsType,
  SigningStatusCountType,
  UserSignatureType,
};
