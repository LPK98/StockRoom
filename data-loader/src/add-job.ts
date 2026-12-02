import { importQueue } from "./queue.js";

const job = await importQueue.add("count-excel-rows", {
  filePath: `${process.env.HOME}/storage/downloads/GK_ITEM_EXPORT_19NOV.xlsx`,
});

console.log("Job added:", job.id);

await importQueue.close();
