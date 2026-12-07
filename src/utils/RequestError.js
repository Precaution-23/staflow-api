// A request the user can fix: one message per field. The message joins
// them (as in yep-api); the fields also go out in the GraphQL error's
// extensions so forms can show each one by its field (src/server.js).
module.exports = class RequestError extends Error {
  constructor(errors) {
    super(errors.map((e) => e.message).join(", "));
    this.errors = errors;
  }
};
