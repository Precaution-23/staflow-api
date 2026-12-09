const { Op } = require("sequelize");
const { GraphQLNonNull, GraphQLList, GraphQLID, GraphQLString } = require("graphql");
const { sequelize, models } = require("../../database/models");
const RequestError = require("../utils/RequestError");
const { FolderType, CategoryType, CategoryInput } = require("./types/documents");
const { text } = require("../helpers/documents");

// Folders (company documents, documents.manage) and categories (personal
// documents, documents.people) are both a named, ordered list. These make
// their create, update, delete and reorder fields.
const KINDS = {
  folder: {
    model: "DocumentFolder",
    type: FolderType,
    permission: "documents.manage",
    doing: "change document folders",
    label: "folder",
    documents: { model: "CompanyDocument", field: "folder_id", left: "They move out of any folder." },
  },
  category: {
    model: "DocumentCategory",
    type: CategoryType,
    permission: "documents.people",
    doing: "change document categories",
    label: "category",
    documents: { model: "PersonalDocument", field: "category_id", left: "They're kept, with no category." },
  },
};

const all = (kind) => models[KINDS[kind].model].findAll({ order: [["position", "ASC"], ["name", "ASC"]] });

async function check(kind, input, row = null) {
  const k = KINDS[kind];
  const values = {};
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  if (!row || input.name !== undefined) {
    const name = text(input.name);
    if (!name) fail("name", "Name is required");
    else if (name.length > 80) fail("name", "Use 80 characters or fewer");
    else {
      const clash = await models[k.model].findOne({
        where: { name: { [Op.iLike]: name.replace(/[\\%_]/g, (c) => `\\${c}`) }, ...(row ? { id: { [Op.ne]: row.id } } : {}) },
      });
      if (clash) fail("name", `There's already a ${clash.name} ${k.label}`);
      values.name = name;
    }
  }
  if (kind === "category") {
    if (input.description !== undefined) {
      values.description = text(input.description);
      if (values.description && values.description.length > 300) fail("description", "Use 300 characters or fewer");
    }
    for (const f of ["hr_only", "employee_upload"]) if (input[f] !== undefined && input[f] !== null) values[f] = !!input[f];
    // People can't add to a category they can't see
    const hrOnly = values.hr_only ?? row?.hr_only;
    if (hrOnly && (values.employee_upload ?? row?.employee_upload)) values.employee_upload = false;
  }
  if (errors.length) throw new RequestError(errors);
  return values;
}

const create = (kind) => ({
  type: new GraphQLNonNull(KINDS[kind].type),
  description: `Adds a ${KINDS[kind].label} at the end (${KINDS[kind].permission})`,
  args: kind === "category" ? { input: { type: new GraphQLNonNull(CategoryInput) } } : { name: { type: new GraphQLNonNull(GraphQLString) } },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need(KINDS[kind].permission, KINDS[kind].doing);
    const values = await check(kind, args.input ?? args);
    const position = (await models[KINDS[kind].model].max("position")) ?? -1;
    return models[KINDS[kind].model].create({ ...values, position: position + 1 });
  },
});

const update = (kind) => ({
  type: new GraphQLNonNull(KINDS[kind].type),
  description: `Changes a ${KINDS[kind].label} (${KINDS[kind].permission})`,
  args: {
    id: { type: new GraphQLNonNull(GraphQLID) },
    ...(kind === "category" ? { input: { type: new GraphQLNonNull(CategoryInput) } } : { name: { type: new GraphQLNonNull(GraphQLString) } }),
  },
  async resolve(_, args, context) {
    const ctx = await context();
    ctx.need(KINDS[kind].permission, KINDS[kind].doing);
    const row = await models[KINDS[kind].model].findByPk(args.id);
    if (!row) throw new Error(`That ${KINDS[kind].label} wasn't found`);
    return row.update(await check(kind, args.input ?? { name: args.name }, row));
  },
});

const remove = (kind) => ({
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(KINDS[kind].type))),
  description: `Deletes a ${KINDS[kind].label} (${KINDS[kind].permission}). Its documents stay: ${KINDS[kind].documents.left} Returns the rest.`,
  args: { id: { type: new GraphQLNonNull(GraphQLID) } },
  async resolve(_, { id }, context) {
    const ctx = await context();
    ctx.need(KINDS[kind].permission, KINDS[kind].doing);
    const row = await models[KINDS[kind].model].findByPk(id);
    if (!row) throw new Error(`That ${KINDS[kind].label} wasn't found`);
    await row.destroy();
    return all(kind);
  },
});

const reorder = (kind) => ({
  type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(KINDS[kind].type))),
  description: `Puts ${KINDS[kind].label === "category" ? "categories" : "folders"} in this order (${KINDS[kind].permission})`,
  args: { ids: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(GraphQLID))) } },
  async resolve(_, { ids }, context) {
    const ctx = await context();
    ctx.need(KINDS[kind].permission, KINDS[kind].doing);
    const rows = await all(kind);
    const wanted = ids.map(Number);
    const ordered = [...wanted.map((i) => rows.find((r) => r.id === i)).filter(Boolean), ...rows.filter((r) => !wanted.includes(r.id))];
    await sequelize.transaction(async (transaction) => {
      for (const [position, r] of ordered.entries()) if (r.position !== position) await r.update({ position }, { transaction });
    });
    return all(kind);
  },
});

module.exports = { create, update, remove, reorder };
