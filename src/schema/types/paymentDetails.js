const { GraphQLObjectType, GraphQLInputObjectType, GraphQLNonNull, GraphQLString, GraphQLBoolean, GraphQLList } = require("graphql");

const str = { type: GraphQLString };
const nnStr = { type: new GraphQLNonNull(GraphQLString) };
const nnBool = { type: new GraphQLNonNull(GraphQLBoolean) };

const detailFields = () => ({
  bank_name: str,
  bank_account_name: str,
  bank_account_number: str,
  bank_branch: str,
  bank_swift: { ...str, description: "For payments from outside Ghana" },
  momo_network: { ...str, description: "MTN MoMo, Telecel Cash or AT Money" },
  momo_number: str,
  momo_name: { ...str, description: "The name the number is registered in" },
  billing_email: { ...str, description: "Where companies write about bills. Empty: STAFLOW_TEAM_EMAIL" },
  billing_phone: str,
  note: { ...str, description: "Shown under the details, e.g. when payments are checked" },
});

const PaymentLineType = new GraphQLObjectType({
  name: "PaymentLine",
  fields: () => ({ label: str, value: nnStr }),
});

const PaymentSectionType = new GraphQLObjectType({
  name: "PaymentSection",
  fields: () => ({ title: nnStr, lines: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(PaymentLineType))) } }),
});

const PaymentDetailsType = new GraphQLObjectType({
  name: "PaymentDetails",
  description: "How companies pay StaFlow (helpers/paymentDetails.js)",
  fields: () => ({
    ...detailFields(),
    has_bank: nnBool,
    has_momo: nnBool,
    updated_by_name: str,
    updated_at: str,
    contact_email: { ...nnStr, description: "The billing email, or the team's when none is given" },
    contact_phone: str,
    sections: {
      type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(PaymentSectionType))),
      description: "How to pay, as invoices show it. Empty when nothing is set",
    },
  }),
});

const PaymentDetailsInput = new GraphQLInputObjectType({
  name: "PaymentDetailsInput",
  fields: () => Object.fromEntries(Object.entries(detailFields()).map(([k, v]) => [k, { type: v.type }])),
});

module.exports = { PaymentDetailsType, PaymentDetailsInput };
