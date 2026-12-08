const { GraphQLNonNull, GraphQLList } = require("graphql");
const { RoleType } = require("../../types/roles");
const { sequelize, models } = require("../../../../database/models");

module.exports = {
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(RoleType))),
  description: "The company's roles: HR admin first, then the rest A to Z. Everyone can see them.",
  async resolve(_, __, context) {
    await context();
    return models.Role.findAll({ order: [[sequelize.literal("key IS NULL"), "ASC"], ["name", "ASC"]] });
  },
};
