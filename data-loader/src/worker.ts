import { Worker } from "bullmq";
import { connection } from "./connection.js";
import XLSX from "xlsx";

const worker = new Worker(
  "stockroom-data-import",
  async (job) => {
    const workbook = XLSX.readFile(job.data.filePath);

    const sheet = workbook.Sheets[workbook.SheetNames[0]];

    const rows = XLSX.utils.sheet_to_json(sheet);

    console.log("Total data rows:", rows.length);
  },
  { connection }
);

worker.on("completed", (job) => {
  console.log(`Job ${job.id} completed.`);
});

worker.on("failed", (job, error) => {
  console.error(`Job ${job?.id} failed:`, error.message);
});

console.log("StockRoom Data Loader worker is running.");
