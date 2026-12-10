const { GraphQLObjectType, GraphQLInputObjectType, GraphQLNonNull, GraphQLID, GraphQLInt, GraphQLString, GraphQLBoolean, GraphQLList } = require("graphql");
const { models } = require("../../../database/models");
const { UserType, DepartmentType } = require("./people");
const announcements = require("../../helpers/announcements");

const { User, Department, AnnouncementRead } = models;

// Announcements

const nn = (type) => new GraphQLNonNull(type);
const list = (type) => nn(new GraphQLList(nn(type)));
const iso = (field) => ({ type: GraphQLString, resolve: (r) => (r[field] ? new Date(r[field]).toISOString() : null) });

const AnnouncementType = new GraphQLObjectType({
  name: "Announcement",
  fields: {
    id: { type: nn(GraphQLID) },
    title: { type: nn(GraphQLString) },
    body: { type: nn(GraphQLString), description: "Plain text; line breaks kept" },
    category: { type: nn(GraphQLString), description: announcements.CATEGORIES.join(" | ") },
    audience: { type: nn(GraphQLString), description: announcements.AUDIENCES.join(" | ") },
    departments: {
      type: list(DepartmentType),
      description: "When audience is departments (they reach their sub-departments too)",
      resolve: (a) => (a.department_ids?.length ? Department.findAll({ where: { id: a.department_ids }, order: [["name", "ASC"]] }) : []),
    },
    status: { type: nn(GraphQLString), description: "draft | published" },
    pinned: { type: nn(GraphQLBoolean) },
    send_email: { type: nn(GraphQLBoolean), description: "Email the audience when it's published" },
    emailed: { type: nn(GraphQLBoolean), resolve: (a) => !!a.emailed_at },
    published_at: iso("published_at"),
    updatedAt: iso("updatedAt"),
    author: { type: UserType, resolve: (a) => (a.author_id ? User.findByPk(a.author_id) : null) },
    read: {
      type: nn(GraphQLBoolean),
      description: "Whether the signed-in person has read it",
      async resolve(a, _, context) {
        const ctx = await context();
        return (await AnnouncementRead.count({ where: { announcement_id: a.id, user_id: ctx.user.id } })) > 0;
      },
    },
    read_count: {
      type: GraphQLInt,
      description: "How many of its audience have read it (announcements.manage)",
      async resolve(a, _, context) {
        const ctx = await context();
        if (!announcements.manages(ctx)) return null;
        const reads = await announcements.readers(a);
        return reads.filter((r) => r.read_at).length;
      },
    },
    audience_count: {
      type: GraphQLInt,
      description: "How many active people it reaches (announcements.manage)",
      async resolve(a, _, context) {
        const ctx = await context();
        return announcements.manages(ctx) ? (await announcements.audienceOf(a)).length : null;
      },
    },
  },
});

const AnnouncementPageType = new GraphQLObjectType({
  name: "AnnouncementPage",
  fields: {
    total: { type: nn(GraphQLInt) },
    unread: { type: nn(GraphQLInt), description: "Published ones in this list the signed-in person hasn't read" },
    items: { type: list(AnnouncementType) },
  },
});

const AnnouncementReaderType = new GraphQLObjectType({
  name: "AnnouncementReader",
  fields: {
    user: { type: nn(UserType) },
    read_at: iso("read_at"),
  },
});

const AnnouncementInput = new GraphQLInputObjectType({
  name: "AnnouncementInput",
  fields: {
    title: { type: GraphQLString },
    body: { type: GraphQLString },
    category: { type: GraphQLString },
    audience: { type: GraphQLString, description: "everyone (the default) | departments" },
    department_ids: { type: new GraphQLList(nn(GraphQLID)) },
    pinned: { type: GraphQLBoolean },
    send_email: { type: GraphQLBoolean },
  },
});

module.exports = { AnnouncementType, AnnouncementPageType, AnnouncementReaderType, AnnouncementInput };
