const fs = require("fs");
const path = require("path");
const { GraphQLObjectType } = require("graphql");

// Every other file here is one field, named after the file
const fields = {};
fs.readdirSync(__dirname)
  .filter((f) => f !== "index.js" && f.endsWith(".js"))
  .sort()
  .forEach((f) => {
    fields[path.basename(f, ".js")] = require(path.join(__dirname, f));
  });

module.exports = new GraphQLObjectType({ name: "RootMutation", fields });
