const { GraphQLNonNull, GraphQLString } = require("graphql");
const { BrandColorsType } = require("../../types/company");
const { brandColors } = require("../../../helpers/brand");

module.exports = {
  type: BrandColorsType,
  description: "The colours a chosen brand colour gives (for the live preview); null if it isn't a colour",
  args: { color: { type: new GraphQLNonNull(GraphQLString) } },
  resolve: (_, { color }) => brandColors(color),
};
