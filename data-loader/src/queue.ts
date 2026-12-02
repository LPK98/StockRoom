import { Queue } from "bullmq";
import { connection } from "./connection.js";

export const importQueue = new Queue("stockroom-data-import", {
  connection,
});
