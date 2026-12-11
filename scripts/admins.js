// StaFlow team accounts for the admin portal (/admin). Run on the server,
// in the staflow-api folder:
//
//   npm run admins                              list them
//   npm run admins -- add <email> "<Full name>"  creates one; prints its password once
//   npm run admins -- password <email>           a new password, printed once
//   npm run admins -- disable <email>            stops them signing in
//   npm run admins -- enable <email>
//
// Everything else (plans, requests, trials) is done in the portal.
require("dotenv").config({ path: __dirname + "/../.env", quiet: true });
const crypto = require("crypto");
const { sequelize, models } = require("../database/models");
const auth = require("../src/helpers/auth");

const { PlatformAdmin } = models;
// Readable but strong: 4 groups of 5, e.g. kq7vd-2mxpa-…
const newPassword = () =>
  Array.from({ length: 4 }, () =>
    Array.from(crypto.randomBytes(5), (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join(""),
  ).join("-");

async function find(email) {
  const admin = await PlatformAdmin.findOne({ where: { email: `${email ?? ""}`.trim().toLowerCase() } });
  if (!admin) throw new Error(`No admin with the email ${email}`);
  return admin;
}

const commands = {
  async list() {
    const all = await PlatformAdmin.findAll({ order: [["name", "ASC"]] });
    if (!all.length) return console.log('No admins yet. Add one: npm run admins -- add you@example.com "Your Name"');
    console.table(all.map((a) => ({ name: a.name, email: a.email, status: a.disabled_at ? "disabled" : "active", "last signed in": a.last_signed_in_at?.toISOString().slice(0, 16) ?? "" })));
  },
  async add(email, name) {
    if (!auth.isEmail(email)) throw new Error("Give a valid email");
    if (!name) throw new Error('Give their name in quotes, e.g. "Ama Mensah"');
    if (await PlatformAdmin.findOne({ where: { email: email.trim().toLowerCase() } })) throw new Error("That email is already an admin");
    const password = newPassword();
    await PlatformAdmin.create({ email, name, password_hash: await auth.hashPassword(password) });
    console.log(`\n${name} can sign in to the admin portal (/admin) with:\n  email:    ${email}\n  password: ${password}\n\nThis password isn't shown again.\n`);
  },
  async password(email) {
    const admin = await find(email);
    const password = newPassword();
    await admin.update({ password_hash: await auth.hashPassword(password) });
    console.log(`\nNew password for ${admin.email}: ${password}\nThis password isn't shown again.\n`);
  },
  async disable(email) {
    await (await find(email)).update({ disabled_at: new Date() });
    console.log(`${email} can no longer sign in.`);
  },
  async enable(email) {
    await (await find(email)).update({ disabled_at: null });
    console.log(`${email} can sign in again.`);
  },
};

(async () => {
  const [command = "list", ...args] = process.argv.slice(2);
  if (!commands[command]) throw new Error(`Unknown command "${command}". Use list, add, password, disable or enable`);
  await commands[command](...args);
})()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
