const { GraphQLNonNull, GraphQLString, GraphQLID } = require("graphql");
const { UserType } = require("../../types/people");
const { targetPerson, checkProfile } = require("../../../helpers/people");
const RequestError = require("../../../utils/RequestError");
const { models } = require("../../../../database/models");

const { EmployeeProfile } = models;
const fieldArgs = Object.fromEntries(
  [...EmployeeProfile.JOB_FIELDS, ...EmployeeProfile.PERSONAL_FIELDS].map((f) => [f, { type: GraphQLString }]),
);
EmployeeProfile.JOB_FIELDS.forEach((f) => (fieldArgs[f].description = "HR only"));
["start_date", "confirmation_date", "date_of_birth"].forEach((f) => (fieldArgs[f].description = `${fieldArgs[f].description ? "HR only. " : ""}YYYY-MM-DD`));
fieldArgs.employment_type.description = `HR only. ${EmployeeProfile.EMPLOYMENT_TYPES.join(" | ")}`;
fieldArgs.gender.description = EmployeeProfile.GENDERS.join(" | ");
fieldArgs.marital_status.description = EmployeeProfile.MARITAL_STATUSES.join(" | ");

module.exports = {
  type: new GraphQLNonNull(UserType),
  description:
    "Changes profile details: only the fields sent change; send null or empty to clear one. Your own personal details, or anyone's (and job details) for HR.",
  args: { user_id: { type: GraphQLID, description: "HR only; leave out for your own" }, ...fieldArgs },
  async resolve(_, args, context) {
    const ctx = await context();
    const user = await targetPerson(ctx, args.user_id);
    const jobChanges = EmployeeProfile.JOB_FIELDS.filter((f) => args[f] !== undefined);
    if (!ctx.isHR && jobChanges.length) throw new Error("Only HR can change job details");

    const profile = await EmployeeProfile.forUser(user.id);
    const { values, errors } = checkProfile({ ...args, current: profile });
    if (errors.length) throw new RequestError(errors);
    profile.set(values);
    await profile.save();
    user.profile = profile;
    return user;
  },
};
