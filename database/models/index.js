"use strict";

const fs = require("fs");
const path = require("path");
const { Sequelize } = require("sequelize");
const sequelize = require("../../config/sequelize");

// Loads every model file here, then their associations
const models = {};

fs.readdirSync(__dirname)
  .filter((f) => f !== "index.js" && f.endsWith(".js"))
  .forEach((f) => {
    const model = require(path.join(__dirname, f))(sequelize, Sequelize.DataTypes);
    models[model.name] = model;
  });

Object.values(models).forEach((m) => m.associate && m.associate(models));

module.exports = { sequelize, Sequelize, models };
