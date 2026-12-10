const g = require("graphql");
const T = require("../../types/onboarding");
const o = require("../../../helpers/onboarding");
const { sequelize, models } = require("../../../../database/models");

const { Op } = require("sequelize");
const STATUSES = ["active", "completed", "cancelled"];

module.exports = {
  type: new g.GraphQLNonNull(T.OnboardingsType),
  description: "Everyone being onboarded (or offboarded: kind offboarding), soonest date first. Needs onboarding.manage or offboarding.manage.",
  args: {
    kind: { type: g.GraphQLString, description: "onboarding (default) or offboarding" },
    status: { type: g.GraphQLString, description: STATUSES.join(" | ") + "; all when empty" },
    search: { type: g.GraphQLString, description: "The new hire's name or email" },
    user_id: { type: g.GraphQLID },
    offset: { type: g.GraphQLInt },
    limit: { type: g.GraphQLInt },
  },
  async resolve(_, args, context) {
    const kind = o.checkKind(args.kind);
    o.needManage(await context(), kind, `see ${kind}`);
    const where = { kind };
    if (args.status) {
      if (!STATUSES.includes(args.status)) throw new Error("Unknown status");
      where.status = args.status;
    }
    if (args.user_id) where.user_id = args.user_id;
    const term = `${args.search ?? ""}`.trim();
    if (term) {
      const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      const users = await models.User.findAll({
        attributes: ["id"],
        where: {
          [Op.or]: [
            { email: { [Op.iLike]: like } },
            sequelize.where(sequelize.fn("concat", sequelize.col("first_name"), " ", sequelize.col("last_name")), { [Op.iLike]: like }),
          ],
        },
        raw: true,
      });
      where.user_id = users.map((u) => u.id);
    }
    const { count, rows } = await models.Onboarding.findAndCountAll({
      where,
      order: args.status === "active" ? [["start_date", "ASC"], ["id", "ASC"]] : [["start_date", "DESC"], ["id", "DESC"]],
      offset: Math.max(0, args.offset || 0),
      limit: Math.min(100, Math.max(1, args.limit || 20)),
    });
    return { total: count, items: rows };
  },
};
