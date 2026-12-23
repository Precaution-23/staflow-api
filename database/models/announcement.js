"use strict";
const { Model } = require("sequelize");
const stampCompany = require("../stampCompany");

module.exports = (sequelize, DataTypes) => {
  // News HR shares with everyone or chosen departments
  class Announcement extends Model {
    static associate({ User, AnnouncementRead }) {
      Announcement.belongsTo(User, { as: "author", foreignKey: "author_id", constraints: false });
      Announcement.hasMany(AnnouncementRead, { as: "reads", foreignKey: "announcement_id" });
    }
  }
  Announcement.CATEGORIES = ["news", "policy", "event", "celebration", "alert"];
  Announcement.init(
    {
      company_id: { type: DataTypes.INTEGER, allowNull: false },
      title: { type: DataTypes.STRING(200), allowNull: false },
      body: { type: DataTypes.TEXT, allowNull: false },
      category: { type: DataTypes.ENUM(...Announcement.CATEGORIES), defaultValue: "news" },
      audience: { type: DataTypes.ENUM("everyone", "departments"), defaultValue: "everyone" },
      department_ids: { type: DataTypes.JSONB, defaultValue: [] },
      status: { type: DataTypes.ENUM("draft", "published"), defaultValue: "draft" },
      pinned: { type: DataTypes.BOOLEAN, defaultValue: false },
      send_email: { type: DataTypes.BOOLEAN, defaultValue: false },
      published_at: DataTypes.DATE,
      emailed_at: DataTypes.DATE,
      pushed_at: DataTypes.DATE,
      author_id: DataTypes.INTEGER,
    },
    { sequelize, modelName: "Announcement", tableName: "announcements" },
  );
  stampCompany(Announcement);
  return Announcement;
};
