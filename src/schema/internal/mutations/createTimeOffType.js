const { GraphQLNonNull } = require("graphql");
const { TimeOffTypeType, TimeOffTypeInput } = require("../../types/timeOff");
const { checkType } = require("../../../helpers/timeOff");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(TimeOffTypeType),
  description: "Adds a leave type at the end of the list (timeoff.settings)",
  args: { input: { type: new GraphQLNonNull(TimeOffTypeInput) } },
  async resolve(_, { input }, context) {
    const ctx = await context();
    ctx.need("timeoff.settings", "change leave types");
    const { values, errors } = await checkType(input);
    if (errors.length) throw new RequestError(errors);
    const last = await models.TimeOffType.max("position");
    return models.TimeOffType.create({ ...values, position: (last ?? -1) + 1 });
  },
};
