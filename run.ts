// Runs the handler locally against event.json without AWS: items are printed instead of written to DynamoDB.
import { createHandler } from "./src/telemetryProcessor";

const event = require("./event.json");

(async () => {
  const handler = createHandler(async (item) => console.log("Would store:", item));
  const result = await handler(event);
  console.log("Batch result:", result);
})();
