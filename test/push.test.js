const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const webpush = require("web-push");
const { resetDb, makeCompany, startServer } = require("./helpers");
const { sequelize, models } = require("../database/models");
const tenancy = require("../src/utils/tenancy");
const { signAccess } = require("../src/helpers/jwt");
const pushes = require("../src/helpers/push");

const keys = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = keys.publicKey;
process.env.VAPID_PRIVATE_KEY = keys.privateKey;

let api, owner, staff, other;
const as = (u, fn) => tenancy.runAs({ companyId: u.company_id, userId: u.id }, fn);
const token = (u) => signAccess(u);
const ok = (r) => {
  assert.equal(r.errors, undefined, JSON.stringify(r.errors));
  return r.data;
};
const settle = () => new Promise((r) => setTimeout(r, 250));

// What a browser hands over: a real key, so the encryption can run too
let n = 0;
function browser(host = "fcm.googleapis.com") {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: `https://${host}/fcm/send/${(n += 1)}`,
    p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: crypto.randomBytes(16).toString("base64url"),
  };
}
const SAVE = `mutation ($endpoint: String!, $p256dh: String!, $auth: String!, $hello: Boolean) { savePushSubscription(endpoint: $endpoint, p256dh: $p256dh, auth: $auth, hello: $hello) }`;
const turnOn = async (u, b = browser(), hello) => {
  ok(await api.gql(SAVE, { ...b, hello }, token(u)));
  return b;
};
const devices = (u) => as(u, () => models.PushSubscription.findAll({ order: [["id", "ASC"]] }));

before(async () => {
  await resetDb();
  api = await startServer();
  owner = (await makeCompany("Push")).owner;
  other = (await makeCompany("Other")).owner;
  staff = await as(owner, () => models.User.create({ company_id: owner.company_id, email: "kofi@example.com", first_name: "Kofi", last_name: "Mensah", status: "active" }));
});
beforeEach(async () => {
  pushes.outbox.length = 0;
  await as(owner, () => models.PushSubscription.destroy({ where: {} }));
  await as(owner, () => models.User.update({ push_muted: [] }, { where: {} }));
});
after(async () => {
  await api.close();
  await sequelize.close();
});

test("turning them on sends one to that browser; a shared phone moves to whoever turns it on", async () => {
  const phone = await turnOn(staff, browser(), true);
  assert.deepEqual(pushes.outbox.map((m) => [m.endpoint, m.title]), [[phone.endpoint, "Notifications are on"]]);
  // Again (each time the app opens): still one, and quiet
  await turnOn(staff, phone);
  await turnOn(owner, phone);
  const rows = await devices(owner);
  assert.deepEqual(rows.map((r) => r.user_id), [owner.id]);
  assert.equal(pushes.outbox.length, 1);
  // Only its owner can turn it off
  const OFF = `mutation ($e: String!) { removePushSubscription(endpoint: $e) }`;
  ok(await api.gql(OFF, { e: phone.endpoint }, token(staff)));
  assert.equal((await devices(owner)).length, 1);
  ok(await api.gql(OFF, { e: phone.endpoint }, token(owner)));
  assert.equal((await devices(owner)).length, 0);
});

test("the API only ever calls the browser makers' services", async () => {
  for (const endpoint of [
    "http://fcm.googleapis.com/x",
    "https://127.0.0.1/x",
    "https://fcm.googleapis.com.evil.test/x",
    "https://evil.test/fcm.googleapis.com",
    "https://fcm.googleapis.com:8443/x",
    "https://user@fcm.googleapis.com/x",
    "not a url",
  ]) {
    const r = await api.gql(SAVE, { ...browser(), endpoint }, token(staff));
    assert.match(r.errors?.[0]?.message ?? "", /can't get notifications/, endpoint);
  }
  assert.ok((await api.gql(SAVE, { ...browser(), p256dh: "short" }, token(staff))).errors);
  assert.ok((await api.gql(SAVE, browser(), undefined)).errors, "signed in only");
  for (const host of ["web.push.apple.com", "updates.push.services.mozilla.com", "wns2-ln2p.notify.windows.com"]) await turnOn(staff, browser(host));
});

test("an announcement reaches everyone's phones once, not its author's, nor another company's", async () => {
  const phone = await turnOn(staff);
  await turnOn(owner);
  await turnOn(other);
  const a = await as(owner, () => models.Announcement.create({ title: "Office party", body: "Friday", author_id: owner.id, status: "draft", send_email: false }));
  const publish = (what) => api.gql(`mutation ($id: ID!) { ${what}(id: $id) { id } }`, { id: a.id }, token(owner));
  ok(await publish("publishAnnouncement"));
  await settle();
  assert.deepEqual(pushes.outbox, [{ endpoint: phone.endpoint, title: "New announcement", body: "Office party", url: `/announcements/${a.id}` }]);
  ok(await publish("unpublishAnnouncement"));
  ok(await publish("publishAnnouncement"));
  await settle();
  assert.equal(pushes.outbox.length, 1, "published again: not sent twice");
});

test("time off: the approver hears, then the person, with no type of leave on the lock screen", async () => {
  await turnOn(staff);
  await turnOn(owner);
  const t = require("../src/helpers/timeOff");
  const company = await as(owner, () => models.Company.findByPk(owner.company_id));
  await as(owner, async () => {
    const type = await models.TimeOffType.findOne({ where: { name: "Sick" } });
    const r = await models.TimeOffRequest.create({ user_id: staff.id, type_id: type.id, approver_id: owner.id, start_date: "2027-02-01", end_date: "2027-02-02", days: 2, status: "pending", created_by: staff.id });
    await t.notifyRequested(company, r);
    await r.update({ status: "approved", decided_by: owner.id });
    await t.notifyDecided(company, r);
  });
  assert.deepEqual(pushes.outbox.map((m) => [m.title, m.url]), [["Time off to approve", "/time-off/approvals"], ["Time off approved", "/time-off"]]);
  assert.match(pushes.outbox[0].body, /^Kofi Mensah asked for time off: /);
  assert.ok(!JSON.stringify(pushes.outbox).includes("Sick"));
});

test("a document to sign says so without its name", async () => {
  await turnOn(staff);
  const { askSigners } = require("../src/helpers/signing");
  await as(owner, () => askSigners({ name: "Push", id: owner.company_id }, { id: 9, title: "Disciplinary letter" }, [
    { user_id: staff.id, email: null },
  ]));
  await settle();
  assert.deepEqual(pushes.outbox.map((m) => [m.title, m.body, m.url]), [["Document to sign", "You have a document to sign", "/documents/sign/9"]]);
});

test("a kind turned off stays quiet on every device", async () => {
  await turnOn(staff);
  const SET = `mutation ($k: String!, $on: Boolean!) { setPushKind(kind: $k, on: $on) { public_key muted } }`;
  assert.deepEqual(ok(await api.gql(SET, { k: "announcements", on: false }, token(staff))).setPushKind, { public_key: keys.publicKey, muted: ["announcements"] });
  await as(owner, () => pushes.push([staff.id], "announcements", { title: "x" }));
  assert.equal(pushes.outbox.length, 0);
  await as(owner, () => pushes.push([staff.id], "time_off", { title: "y" }));
  assert.equal(pushes.outbox.length, 1);
  assert.deepEqual(ok(await api.gql(SET, { k: "announcements", on: true }, token(staff))).setPushKind.muted, []);
  assert.ok((await api.gql(SET, { k: "nope", on: true }, token(staff))).errors);
});

test("a phone that turned them off is forgotten; a service that's down isn't an error", async () => {
  await turnOn(staff);
  await turnOn(staff);
  const send = pushes.service.send;
  const [gone] = await devices(staff);
  pushes.service.send = async (s, payload, options) => {
    // What would really be sent can be built: keys, encryption and signature
    const r = webpush.generateRequestDetails(s, payload, options);
    assert.ok(r.body.length && r.headers.Authorization.startsWith("vapid "));
    throw Object.assign(new Error("no"), { statusCode: s.endpoint === gone.endpoint ? 410 : 503 });
  };
  try {
    await as(owner, () => pushes.push([staff.id], "signing", { title: "x" }));
  } finally {
    pushes.service.send = send;
  }
  assert.equal((await devices(staff)).length, 1);
});

test("turning an account off, or its sign-ins ending, stops its notifications", async () => {
  await turnOn(staff);
  ok(await api.gql(`mutation ($id: ID!) { setUserStatus(user_id: $id, status: "disabled") { id } }`, { id: staff.id }, token(owner)));
  assert.equal((await devices(owner)).length, 0);
});

test("without keys the setting isn't offered and nothing is sent", async () => {
  await turnOn(owner);
  delete process.env.VAPID_PRIVATE_KEY;
  try {
    assert.equal(ok(await api.gql("{ pushSettings { public_key muted } }", {}, token(owner))).pushSettings.public_key, null);
    await as(owner, () => pushes.push([owner.id], "signing", { title: "x" }));
    assert.equal(pushes.outbox.length, 0);
  } finally {
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  }
});
