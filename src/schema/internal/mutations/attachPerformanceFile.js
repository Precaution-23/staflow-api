const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const attachments = require("../../../helpers/performanceAttachments");

module.exports = {
  type: new g.GraphQLNonNull(T.PerformanceAttachmentType),
  description: "Adds a file you uploaded (area performance) to your review for a stage (initial | final), optionally tagged with an objective. Up to 5 a review, while it's open",
  args: {
    agreement_id: { type: new g.GraphQLNonNull(g.GraphQLID) },
    stage: { type: new g.GraphQLNonNull(g.GraphQLString) },
    file_id: { type: new g.GraphQLNonNull(g.GraphQLID) },
    objective_id: { type: g.GraphQLID },
  },
  async resolve(_, { agreement_id: id, ...args }, context) {
    const ctx = await context();
    const a = await p.agreementFor(ctx, id);
    return attachments.view(ctx, await attachments.attach(ctx, a, args), a);
  },
};
