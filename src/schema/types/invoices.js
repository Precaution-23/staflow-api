const { GraphQLObjectType, GraphQLNonNull, GraphQLString, GraphQLInt, GraphQLBoolean, GraphQLID } = require("graphql");

const str = { type: GraphQLString };
const nnStr = { type: new GraphQLNonNull(GraphQLString) };
const nnInt = { type: new GraphQLNonNull(GraphQLInt) };

// The amounts on an invoice, worked out (also a new invoice's preview)
const termFields = () => ({
  plan: nnStr,
  price: { ...nnInt, description: "GHS a person a month" },
  active_people: nnInt,
  billed_people: { ...nnInt, description: "Active people, at least 20" },
  months: nnInt,
  free_months: nnInt,
  discount_percent: nnInt,
  subtotal: { ...nnInt, description: "GHS for its months before free months and discount" },
  free_amount: nnInt,
  discount_amount: nnInt,
  credit_amount: { ...nnInt, description: "GHS of leavers' credits taken off" },
  amount: { ...nnInt, description: "GHS to pay" },
  period_start: nnStr,
  period_end: nnStr,
});

const InvoiceTermsType = new GraphQLObjectType({
  name: "InvoiceTerms",
  description: "What an invoice for a company comes to",
  fields: termFields,
});

const InvoiceType = new GraphQLObjectType({
  name: "Invoice",
  description: "1 to 12 months of a company's StaFlow plan, invoiced in GHS",
  fields: () => ({
    id: { type: new GraphQLNonNull(GraphQLID) },
    company_id: { type: new GraphQLNonNull(GraphQLID) },
    number: nnStr,
    kind: { ...nnStr, description: "plan, or topup for extra people part-way through an invoice's months" },
    status: { ...nnStr, description: "unpaid, paid or void" },
    overdue: { type: new GraphQLNonNull(GraphQLBoolean), description: "Unpaid after its due date" },
    company_name: nnStr,
    bill_to_name: str,
    bill_to_email: str,
    ...termFields(),
    issued_on: nnStr,
    due_on: nnStr,
    note: str,
    sent_to: str,
    sent_at: str,
    paid_on: str,
    payment_reference: str,
    void_reason: str,
    admin_name: str,
    created_at: nnStr,
  }),
});

module.exports = { InvoiceType, InvoiceTermsType };
