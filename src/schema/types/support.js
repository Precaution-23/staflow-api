const { GraphQLObjectType, GraphQLInputObjectType, GraphQLNonNull, GraphQLList, GraphQLString, GraphQLID, GraphQLInt, GraphQLBoolean } = require("graphql");
const support = require("../../helpers/support");

const nn = (t) => new GraphQLNonNull(t);
const str = { type: GraphQLString };
const nnStr = { type: nn(GraphQLString) };
const iso = (d) => (d ? new Date(d).toISOString() : null);

const SupportFileType = new GraphQLObjectType({
  name: "SupportFile",
  description: "A screenshot or file sent with a support request",
  fields: () => ({
    id: { type: nn(GraphQLID) },
    name: nnStr,
    type: nnStr,
    size: { type: nn(GraphQLInt) },
    url: { ...str, description: "A short-lived link" },
  }),
});

// The fields both sides see
const common = () => ({
  id: { type: nn(GraphQLID) },
  reference: { ...nnStr, description: "SR-0012", resolve: (r) => support.reference(r.number) },
  kind: { ...nnStr, description: "problem, feature, question or billing" },
  impact: { ...str, description: "For problems: blocking, slow or minor" },
  subject: nnStr,
  details: nnStr,
  page: str,
  status: { ...nnStr, description: "new, in_progress, waiting, done or wont_do" },
  status_changed_at: { ...str, resolve: (r) => iso(r.status_changed_at) },
  requester_name: nnStr,
  files: { type: nn(new GraphQLList(nn(SupportFileType))), resolve: (r) => support.attachments(r) },
  created_at: { ...nnStr, resolve: (r) => iso(r.created_at ?? r.createdAt) },
});

const SupportRequestType = new GraphQLObjectType({
  name: "SupportRequest",
  description: "A request sent to the StaFlow team from the help button",
  fields: () => ({
    ...common(),
    mine: { type: nn(GraphQLBoolean), description: "Sent by whoever's signed in", resolve: (r) => !!r._mine },
  }),
});

const AdminSupportRequestType = new GraphQLObjectType({
  name: "AdminSupportRequest",
  description: "A support request, for the StaFlow team",
  fields: () => ({
    ...common(),
    company_id: { type: nn(GraphQLID) },
    company_name: nnStr,
    company_slug: nnStr,
    company_plan: nnStr,
    requester_email: nnStr,
    device: str,
    admin_note: { ...str, description: "Only the team sees it" },
    admin_name: str,
  }),
});

const SupportFileInput = new GraphQLInputObjectType({
  name: "SupportFileInput",
  fields: () => ({
    file_name: nnStr,
    file_type: { ...nnStr, description: "PNG, JPG, WebP or PDF" },
    data: { ...nnStr, description: "The file as base64, at most 5 MB" },
  }),
});

const SupportRequestInput = new GraphQLInputObjectType({
  name: "SupportRequestInput",
  fields: () => ({
    kind: { ...nnStr, description: "problem, feature, question or billing" },
    impact: { ...str, description: "For problems: blocking, slow or minor" },
    subject: nnStr,
    details: nnStr,
    page: { ...str, description: "Where they were in StaFlow" },
    device: { ...str, description: "Their browser and device" },
    files: { type: new GraphQLList(nn(SupportFileInput)), description: "Up to 3" },
  }),
});

module.exports = { SupportRequestType, AdminSupportRequestType, SupportRequestInput };
