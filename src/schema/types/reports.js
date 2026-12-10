const { GraphQLObjectType, GraphQLNonNull, GraphQLString, GraphQLFloat, GraphQLList } = require("graphql");
const { GraphQLJSONObject } = require("graphql-type-json");

// Reports

const nn = (type) => new GraphQLNonNull(type);
const list = (type) => nn(new GraphQLList(nn(type)));

const ReportInfoType = new GraphQLObjectType({
  name: "ReportInfo",
  description: "A report the signed-in person can run",
  fields: {
    key: { type: nn(GraphQLString) },
    title: { type: nn(GraphQLString) },
    description: { type: nn(GraphQLString) },
    icon: { type: nn(GraphQLString) },
  },
});

const ReportColumnType = new GraphQLObjectType({
  name: "ReportColumn",
  fields: {
    key: { type: nn(GraphQLString) },
    label: { type: nn(GraphQLString) },
    type: { type: nn(GraphQLString), description: "text | number | date | money" },
  },
});

const ReportStatType = new GraphQLObjectType({
  name: "ReportStat",
  fields: { label: { type: nn(GraphQLString) }, value: { type: nn(GraphQLString) } },
});

const ReportSeriesType = new GraphQLObjectType({
  name: "ReportSeries",
  fields: { name: { type: nn(GraphQLString) }, data: { type: list(GraphQLFloat) } },
});

const ReportChartType = new GraphQLObjectType({
  name: "ReportChart",
  fields: {
    kind: { type: nn(GraphQLString), description: "line | bar" },
    labels: { type: list(GraphQLString) },
    series: { type: list(ReportSeriesType) },
  },
});

const ReportType = new GraphQLObjectType({
  name: "Report",
  fields: {
    key: { type: nn(GraphQLString) },
    title: { type: nn(GraphQLString) },
    description: { type: nn(GraphQLString) },
    from: { type: nn(GraphQLString) },
    to: { type: nn(GraphQLString) },
    columns: { type: list(ReportColumnType) },
    rows: { type: list(GraphQLJSONObject), description: "One object per row, keyed by column key" },
    summary: { type: list(ReportStatType) },
    chart: { type: ReportChartType },
  },
});

module.exports = { ReportInfoType, ReportType };
