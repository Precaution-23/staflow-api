const g = require("graphql");
const T = require("../../types/performance");
const p = require("../../../helpers/performance");
const attachments = require("../../../helpers/performanceAttachments");

module.exports = {
  type: new g.GraphQLNonNull(T.PerformanceAttachmentType),
  description: "Tags one of your review's files with the objective it supports (null: none), while the review is open",
  args: { id: { type: new g.GraphQLNonNull(g.GraphQLID) }, objective_id: { type: g.GraphQLID } },
  async resolve(_, { id, objective_id: objectiveId }, context) {
    const ctx = await context();
    const att = await attachments.setObjective(ctx, id, objectiveId ?? null);
    return attachments.view(ctx, att, await p.agreementFor(ctx, att.agreement_id));
  },
};
