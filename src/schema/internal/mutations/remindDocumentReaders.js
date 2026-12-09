const { GraphQLNonNull, GraphQLID, GraphQLList, GraphQLInt } = require("graphql");
const d = require("../../../helpers/documents");

module.exports = {
  type: new GraphQLNonNull(GraphQLInt),
  description:
    "Emails people who haven't confirmed a must-read document (documents.manage): everyone, or just these. Returns how many were emailed.",
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    user_ids: { type: new GraphQLList(new GraphQLNonNull(GraphQLID)), description: "Leave out for everyone who hasn't" },
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need("documents.manage", "remind people to read documents");
    const doc = await d.findVisible(ctx, args.id);
    if (!doc.must_read) throw new Error("This document doesn't need confirming");
    let who = (await d.readStatus(doc)).filter((s) => !s.confirmed_at).map((s) => s.user);
    if (args.user_ids) {
      const wanted = args.user_ids.map(Number);
      who = who.filter((u) => wanted.includes(u.id));
    }
    who = who.filter((u) => u.id !== Number(ctx.user.id));
    if (!who.length) return 0;
    await doc.update({ reminded_at: new Date() });
    d.notify(d.askToRead, ctx.company, doc, { who, reminder: true });
    return who.length;
  },
};
