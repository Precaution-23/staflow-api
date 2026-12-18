const { GraphQLNonNull, GraphQLList, GraphQLBoolean } = require("graphql");
const { SupportRequestType } = require("../../types/support");
const support = require("../../../helpers/support");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(SupportRequestType))),
  description: "Your support requests, newest first. everyone: the whole company's (the owner and HR only)",
  args: { everyone: { type: GraphQLBoolean } },
  async resolve(_, { everyone }, context) {
    const ctx = await context({ whileEnded: true });
    const rows = await support.list(ctx, { everyone: !!everyone });
    for (const r of rows) r._mine = Number(r.user_id) === Number(ctx.user.id);
    return rows;
  },
};
