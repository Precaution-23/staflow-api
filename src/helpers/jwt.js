const jwt = require("jsonwebtoken");

const SECRET = () => {
  if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET is not set");
  return process.env.JWT_SECRET;
};

// Access tokens are short; refresh tokens (auth_tokens) keep people signed in
const ACCESS_TTL = "1h";

const signAccess = (user) =>
  jwt.sign({ sub: user.id, cid: user.company_id }, SECRET(), {
    expiresIn: ACCESS_TTL,
    audience: "staflow",
  });

// { userId, companyId }, or null for a missing, forged or expired token
function verifyAccess(token) {
  if (!token) return null;
  try {
    const p = jwt.verify(token, SECRET(), { audience: "staflow" });
    return { userId: Number(p.sub), companyId: Number(p.cid) };
  } catch {
    return null;
  }
}

module.exports = { signAccess, verifyAccess, ACCESS_TTL };
