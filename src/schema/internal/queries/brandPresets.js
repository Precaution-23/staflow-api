const { GraphQLNonNull, GraphQLList } = require("graphql");
const { BrandPresetType } = require("../../types/company");
const { PRESETS } = require("../../../helpers/brand");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(BrandPresetType))),
  description: "Suggested brand colours",
  resolve: () => PRESETS,
};
