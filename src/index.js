require("dotenv").config({ path: __dirname + "/../.env", quiet: true });

const app = require("./server");
const jobs = require("./jobs");

const port = process.env.PORT || 3010;

jobs.start();

app.listen(port, () => {
  console.log(`StaFlow API on http://localhost:${port}/graphql`);
});
