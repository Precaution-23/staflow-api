const webpush = require("web-push");
const { models } = require("../../database/models");

const { PushSubscription, User } = models;

// Notifications on people's phones and computers, sent through the browser
// makers' own services (Google, Apple, Mozilla, Microsoft). They go beside
// the emails, never instead of them: phones may delay or drop them.
//
// They show on locked screens, so the text stays vague: no type of leave,
// no document names, no amounts.
//
// Off until VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are set
// (npx web-push generate-vapid-keys). Changing them turns everyone's off.
//
// In tests nothing is sent: messages collect in `outbox`.

const KINDS = ["time_off", "approvals", "signing", "reading", "payslips", "surveys", "announcements", "clock"];
// Everything is on until turned off (users.push_muted), except reminders to
// clock in and out, which people ask for (users.push_clock)
const wants = (user, kind) => (kind === "clock" ? user.push_clock : !user.push_muted.includes(kind));
const MAX_DEVICES = 10;
const AT_ONCE = 25;

const outbox = [];
const service = {
  send: async (subscription, payload, options) => {
    if (process.env.NODE_ENV === "test") return outbox.push({ endpoint: subscription.endpoint, ...JSON.parse(payload) });
    return webpush.sendNotification(subscription, payload, options);
  },
};

const publicKey = () => (process.env.VAPID_PRIVATE_KEY && process.env.VAPID_PUBLIC_KEY) || null;

// Only the browser makers' services: the address comes from the browser, and
// the API must never be made to call anywhere else
const HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
function isPushService(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.port && !url.username && HOSTS.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}

const isKey = (v, bytes) => /^[A-Za-z0-9_-]+=*$/.test(v) && Buffer.from(v, "base64url").length === bytes;

async function sendTo(subscription, message, urgency) {
  try {
    await service.send(
      { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
      JSON.stringify(message),
      {
        TTL: 24 * 60 * 60,
        urgency,
        timeout: 10000,
        vapidDetails: {
          subject: `mailto:${process.env.STAFLOW_TEAM_EMAIL || process.env.MAIL_FROM_ADDRESS || "hello@staflow.app"}`,
          publicKey: process.env.VAPID_PUBLIC_KEY,
          privateKey: process.env.VAPID_PRIVATE_KEY,
        },
      },
    );
  } catch (e) {
    // Turned off on that phone, or the app was removed
    if (e.statusCode === 404 || e.statusCode === 410) return subscription.destroy();
    console.error("Notification failed", e.statusCode ?? "", e.message);
  }
}

/**
 * Notifies these people wherever they turned notifications on, unless they
 * turned this kind off. message: { title, body, url (a page: "/time-off") }.
 * Call it as the company. It never throws, so it can't stop an email or a
 * request.
 */
async function push(userIds, kind, message) {
  try {
    if (!publicKey()) return;
    const subscriptions = await PushSubscription.findAll({ where: { user_id: [...new Set(userIds.filter(Boolean).map(Number))] } });
    if (!subscriptions.length) return;
    const people = await User.findAll({ where: { id: subscriptions.map((s) => s.user_id), status: "active" }, attributes: ["id", "push_muted", "push_clock"] });
    const wanted = new Set(people.filter((u) => wants(u, kind)).map((u) => u.id));
    const to = subscriptions.filter((s) => wanted.has(s.user_id));
    for (let i = 0; i < to.length; i += AT_ONCE) {
      await Promise.all(to.slice(i, i + AT_ONCE).map((s) => sendTo(s, message, "normal")));
    }
  } catch (e) {
    console.error(`Notifications (${kind}) failed`, e.message);
  }
}

const settings = (user) => ({ public_key: publicKey(), muted: KINDS.filter((k) => !wants(user, k)) });

// Turns notifications on for this browser. Someone else's before (a shared
// phone): it's theirs now. hello: sends one straight away, so they see it work.
async function subscribe(user, { endpoint, p256dh, auth, hello }) {
  if (!publicKey()) throw new Error("Notifications aren't available yet");
  if (endpoint.length > 1000 || !isPushService(endpoint) || !isKey(p256dh, 65) || !isKey(auth, 16)) {
    throw new Error("This browser can't get notifications");
  }
  const [row] = await PushSubscription.upsert(
    { company_id: user.company_id, user_id: user.id, endpoint, p256dh, auth },
    { conflictFields: ["company_id", "endpoint"] },
  );
  const mine = await PushSubscription.findAll({ where: { user_id: user.id }, order: [["updatedAt", "DESC"], ["id", "DESC"]] });
  for (const old of mine.slice(MAX_DEVICES)) await old.destroy();
  if (hello) await sendTo(row, { title: "Notifications are on", body: "This is how they'll look.", url: "/dashboard" }, "high");
  return true;
}

async function unsubscribe(user, endpoint) {
  await PushSubscription.destroy({ where: { user_id: user.id, endpoint } });
  return true;
}

// Every device, when their sign-ins are ended. The ones still signed in
// turn theirs on again when StaFlow next opens (staflow-web utils/push.ts).
const forgetDevices = (userId, transaction) => PushSubscription.destroy({ where: { user_id: userId }, transaction });

async function setKind(user, kind, on) {
  if (!KINDS.includes(kind)) throw new Error("Unknown kind of notification");
  if (kind === "clock") await user.update({ push_clock: on });
  else await user.update({ push_muted: KINDS.filter((k) => (k === kind ? !on : user.push_muted.includes(k))) });
  return settings(user);
}

module.exports = { KINDS, push, settings, subscribe, unsubscribe, forgetDevices, setKind, isPushService, outbox, service };
