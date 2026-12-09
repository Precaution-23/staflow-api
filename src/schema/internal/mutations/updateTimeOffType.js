const { GraphQLNonNull, GraphQLID } = require("graphql");
const { TimeOffTypeType, TimeOffTypeInput } = require("../../types/timeOff");
const { checkType } = require("../../../helpers/timeOff");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(TimeOffTypeType),
  description: "Changes a leave type's rules, or archives it with active: false (timeoff.settings). Requests already made keep their days.",
  args: { id: { type: new GraphQLNonNull(GraphQLID) }, input: { type: new GraphQLNonNull(TimeOffTypeInput) } },
  async resolve(_, { id, input }, context) {
    const ctx = await context();
    ctx.need("timeoff.settings", "change leave types");
    const type = await models.TimeOffType.findByPk(id);
    if (!type) throw new Error("Leave type not found");
    const { values, errors } = await checkType(input, { type });
    if (errors.length) throw new RequestError(errors);
    return type.update(values);
  },
};
