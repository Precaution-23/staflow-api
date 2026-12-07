"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // One stored file. Branding sits in the public bucket; everything else is
  // private and read through short-lived links (src/helpers/files.js).
  class File extends Model {
    static associate({ User }) {
      File.belongsTo(User, { as: "uploader", foreignKey: "uploaded_by" });
    }
  }

  File.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      bucket: { type: DataTypes.ENUM("public", "private"), allowNull: false },
      path: { type: DataTypes.STRING(500), allowNull: false },
      area: { type: DataTypes.STRING(30), allowNull: false },
      owner_type: DataTypes.STRING(30),
      owner_id: DataTypes.INTEGER,
      original_name: { type: DataTypes.STRING(255), allowNull: false },
      content_type: { type: DataTypes.STRING(120), allowNull: false },
      size: { type: DataTypes.INTEGER, defaultValue: 0 },
      status: { type: DataTypes.ENUM("pending", "ready"), defaultValue: "pending" },
      uploaded_by: DataTypes.INTEGER,
    },
    { sequelize, modelName: "File", tableName: "files" },
  );

  stampCompany(File);
  return File;
};
