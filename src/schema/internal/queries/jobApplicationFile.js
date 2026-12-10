const { GraphQLNonNull, GraphQLID, GraphQLString } = require("graphql");
const { models } = require("../../../../database/models");
const { JobApplicationFileType } = require("../../types/hiring");
const { assertCanViewApplication } = require("../../../helpers/hiringAccess");
const storage = require("../../../utils/storage");

const { JobApplication, JobApplicationOffer, File } = models;
const KINDS = ["cv", "cover_letter", "offer_letter"];

module.exports = {
  type: JobApplicationFileType,
  description: "A candidate's CV, cover letter or offer letter with its contents (base64), for the in-app viewer. Offer letters need offer_id",
  args: {
    job_application_id: { type: new GraphQLNonNull(GraphQLID) },
    kind: { type: new GraphQLNonNull(GraphQLString), description: KINDS.join(" | ") },
    offer_id: { type: GraphQLID },
  },
  async resolve(_, args, context) {
    if (!KINDS.includes(args.kind)) throw new Error(`kind must be one of: ${KINDS.join(", ")}`);
    const application = await JobApplication.findByPk(args.job_application_id);
    if (!application) throw new Error("Job application not found");
    // Panel members can open CVs and cover letters; offer letters are HR's
    const { isHR } = await assertCanViewApplication(context, application);
    if (args.kind === "offer_letter" && !isHR) throw new Error("Only HR can view offer letters");

    let fileId;
    if (args.kind === "offer_letter") {
      if (!args.offer_id) throw new Error("offer_id is required for an offer letter");
      const offer = await JobApplicationOffer.findOne({ where: { id: args.offer_id, job_application_id: application.id } });
      if (!offer) throw new Error("Offer not found");
      fileId = offer.letter_file_id;
    } else {
      fileId = application[`${args.kind}_file_id`];
    }
    const file = fileId && (await File.findByPk(fileId));
    if (!file) throw new Error("No file was uploaded");
    const buffer = await storage.read(file.bucket, file.path);
    return { name: file.original_name, type: file.content_type, size: buffer.length, data: buffer.toString("base64") };
  },
};
