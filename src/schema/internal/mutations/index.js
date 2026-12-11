const fs = require("fs");
const path = require("path");
const { GraphQLObjectType } = require("graphql");
const { wrapFields } = require("../../../helpers/plans");

// Every other file here is one field, named after the file. A field of a
// module the company's plan doesn't have refuses (helpers/plans.js).
const fields = {};
fs.readdirSync(__dirname)
  .filter((f) => f !== "index.js" && f.endsWith(".js"))
  .sort()
  .forEach((f) => {
    fields[path.basename(f, ".js")] = require(path.join(__dirname, f));
  });

module.exports = new GraphQLObjectType({ name: "RootMutation", fields: wrapFields(fields) });
