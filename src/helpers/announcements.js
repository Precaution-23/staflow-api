const { models } = require("../../database/models");
const RequestError = require("../utils/RequestError");
const { departmentsAbove, withSubDepartments } = require("./documents");
const { asPage } = require("./peoplePage");
const { push } = require("./push");
const { sendQuietly, escapeHtml, webUrl } = require("./email");

const { Announcement, AnnouncementRead, Department, DepartmentMember, User } = models;

// Announcements: news HR (announcements.manage) shares with everyone or with
// chosen departments (and the departments under them). Drafts only HR sees;
// published ones show in everyone's feed, pinned first, newest next.
// Reading one marks it read, for unread counts and HR's "seen by".

const CATEGORIES = Announcement.CATEGORIES;
const AUDIENCES = ["everyone", "departments"];

const blank = (v) => v === undefined || v === null || `${v}`.trim() === "";
const fail = (field, message) => new RequestError([{ field, message }]);
const manages = (ctx) => ctx.can("announcements.manage");
const url = (id) => webUrl(`/announcements/${id}`);

// Can someone in these departments (and those above them) see it?
const reaches = (a, mine) => a.audience === "everyone" || (a.department_ids ?? []).some((d) => mine.includes(Number(d)));

function canSee(ctx, a, mine) {
  if (manages(ctx)) return true;
  return a.status === "published" && reaches(a, mine);
}

// The published ones someone can see, pinned first then newest
async function feedFor(ctx) {
  const mine = await departmentsAbove(ctx.user.id);
  const rows = await Announcement.findAll({
    where: { status: "published" },
    order: [["pinned", "DESC"], ["published_at", "DESC"]],
  });
  return rows.filter((a) => reaches(a, mine));
}

// HR: everything, drafts first
const allForHr = () =>
  Announcement.findAll({
    order: [
      ["status", "ASC"], // draft before published
      ["pinned", "DESC"],
      ["published_at", "DESC NULLS FIRST"],
      ["updatedAt", "DESC"],
    ],
  });

async function list(ctx, { scope = "feed", search, category, limit = 20, offset = 0 }) {
  if (scope === "manage") ctx.need("announcements.manage", "see every announcement");
  let rows = scope === "manage" ? await allForHr() : await feedFor(ctx);
  if (category) rows = rows.filter((a) => a.category === category);
  if (!blank(search)) {
    const q = `${search}`.trim().toLowerCase();
    rows = rows.filter((a) => a.title.toLowerCase().includes(q) || a.body.toLowerCase().includes(q));
  }
  const read = await readIds(ctx.user.id, rows.map((a) => a.id));
  const unread = rows.filter((a) => a.status === "published" && !read.has(a.id)).length;
  return { total: rows.length, unread, items: rows.slice(offset, offset + Math.min(limit, 100)) };
}

async function readIds(userId, ids) {
  if (!ids.length) return new Set();
  const rows = await AnnouncementRead.findAll({ where: { user_id: userId, announcement_id: ids }, attributes: ["announcement_id"] });
  return new Set(rows.map((r) => r.announcement_id));
}

async function unreadCount(ctx) {
  const feed = await feedFor(ctx);
  const read = await readIds(ctx.user.id, feed.map((a) => a.id));
  return feed.filter((a) => !read.has(a.id)).length;
}

async function find(ctx, id) {
  const a = await Announcement.findByPk(id);
  const mine = a && !manages(ctx) ? await departmentsAbove(ctx.user.id) : [];
  if (!a || !canSee(ctx, a, mine)) throw new Error("Announcement not found");
  return a;
}

// The active people it reaches
async function audienceOf(a) {
  if (a.audience === "everyone") return User.findAll({ where: { status: "active" }, order: [["first_name", "ASC"], ["last_name", "ASC"]] });
  const ids = await withSubDepartments(a.department_ids ?? []);
  if (!ids.length) return [];
  const members = await DepartmentMember.findAll({ where: { department_id: ids }, attributes: ["user_id"] });
  return User.findAll({
    where: { id: [...new Set(members.map((m) => m.user_id))], status: "active" },
    order: [["first_name", "ASC"], ["last_name", "ASC"]],
  });
}

// HR: who it reaches and when each read it
async function readers(a) {
  const people = await audienceOf(a);
  const reads = await AnnouncementRead.findAll({ where: { announcement_id: a.id } });
  const at = new Map(reads.map((r) => [r.user_id, r.read_at]));
  return asPage(people).map((user) => ({ user, read_at: at.get(user.id) ?? null }));
}

// Checks what HR typed. Returns the values to save.
async function clean(input, existing) {
  const v = {};
  const errors = [];
  const set = (field, value) => (v[field] = value);
  if (input.title !== undefined || !existing) {
    if (blank(input.title)) errors.push({ field: "title", message: "Give it a title" });
    else if (`${input.title}`.trim().length > 200) errors.push({ field: "title", message: "Keep the title under 200 characters" });
    else set("title", `${input.title}`.trim());
  }
  if (input.body !== undefined || !existing) {
    if (blank(input.body)) errors.push({ field: "body", message: "Write the announcement" });
    else if (`${input.body}`.length > 20000) errors.push({ field: "body", message: "Keep it under 20,000 characters" });
    else set("body", `${input.body}`.trim());
  }
  if (input.category !== undefined && input.category !== null) {
    if (!CATEGORIES.includes(input.category)) errors.push({ field: "category", message: "Choose a category" });
    else set("category", input.category);
  }
  const audience = input.audience ?? existing?.audience ?? "everyone";
  if (!AUDIENCES.includes(audience)) errors.push({ field: "audience", message: "Choose who it's for" });
  else set("audience", audience);
  if (audience === "departments") {
    const ids = [...new Set((input.department_ids ?? existing?.department_ids ?? []).map(Number))];
    const found = ids.length ? await Department.count({ where: { id: ids } }) : 0;
    if (!ids.length) errors.push({ field: "department_ids", message: "Choose at least one department" });
    else if (found !== ids.length) errors.push({ field: "department_ids", message: "One of these departments doesn't exist" });
    else set("department_ids", ids);
  } else set("department_ids", []);
  if (input.pinned !== undefined && input.pinned !== null) set("pinned", !!input.pinned);
  if (input.send_email !== undefined && input.send_email !== null) set("send_email", !!input.send_email);
  if (errors.length) throw new RequestError(errors);
  return v;
}

async function save(ctx, id, input) {
  ctx.need("announcements.manage", "write announcements");
  const existing = id ? await Announcement.findByPk(id) : null;
  if (id && !existing) throw new Error("Announcement not found");
  const values = await clean(input, existing);
  if (existing) return existing.update(values);
  return Announcement.create({ ...values, author_id: ctx.user.id, status: "draft" });
}

// Publishes it; emails the audience the first time, when asked to
async function publish(ctx, id) {
  ctx.need("announcements.manage", "publish announcements");
  const a = await Announcement.findByPk(id);
  if (!a) throw new Error("Announcement not found");
  if (a.status === "published") throw fail("status", "This is already published");
  await a.update({ status: "published", published_at: new Date() });
  // The author has read it
  await AnnouncementRead.findOrCreate({ where: { announcement_id: a.id, user_id: ctx.user.id } });
  // Phones, the first time only, whether or not it's emailed
  if (!a.pushed_at) {
    await a.update({ pushed_at: new Date() });
    const ids = (await audienceOf(a)).map((u) => u.id).filter((uid) => uid !== ctx.user.id);
    push(ids, "announcements", { title: "New announcement", body: a.title, url: `/announcements/${a.id}` });
  }
  if (a.send_email && !a.emailed_at) {
    const people = (await audienceOf(a)).filter((u) => u.id !== ctx.user.id);
    const body = escapeHtml(a.body).replace(/\r?\n/g, "<br />");
    for (const u of people) {
      sendQuietly(ctx.company, u.email, "announcementPublished", {
        first_name: u.first_name,
        title: a.title,
        author: ctx.user.fullName(),
        body_html: body,
        button: { label: "Read it in StaFlow", url: url(a.id) },
      });
    }
    await a.update({ emailed_at: new Date() });
  }
  return a;
}

// Back to a draft: it leaves everyone's feed
async function unpublish(ctx, id) {
  ctx.need("announcements.manage", "unpublish announcements");
  const a = await Announcement.findByPk(id);
  if (!a) throw new Error("Announcement not found");
  return a.update({ status: "draft", pinned: false });
}

async function remove(ctx, id) {
  ctx.need("announcements.manage", "delete announcements");
  const a = await Announcement.findByPk(id);
  if (!a) throw new Error("Announcement not found");
  await AnnouncementRead.destroy({ where: { announcement_id: a.id } });
  await a.destroy();
  return true;
}

async function markRead(ctx, id) {
  const a = await find(ctx, id);
  if (a.status === "published") await AnnouncementRead.findOrCreate({ where: { announcement_id: a.id, user_id: ctx.user.id } });
  return a;
}

async function markAllRead(ctx) {
  const feed = await feedFor(ctx);
  const read = await readIds(ctx.user.id, feed.map((a) => a.id));
  const rows = feed.filter((a) => !read.has(a.id)).map((a) => ({ announcement_id: a.id, user_id: ctx.user.id }));
  if (rows.length) await AnnouncementRead.bulkCreate(rows, { ignoreDuplicates: true });
  return rows.length;
}

module.exports = {
  CATEGORIES,
  AUDIENCES,
  manages,
  list,
  unreadCount,
  find,
  audienceOf,
  readers,
  readIds,
  save,
  publish,
  unpublish,
  remove,
  markRead,
  markAllRead,
};
