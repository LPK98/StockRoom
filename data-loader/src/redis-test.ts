import { connection } from "./connection.js";

const response = await connection.ping();

console.log("Redis response:", response);

await connection.quit();
