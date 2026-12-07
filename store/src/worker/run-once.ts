import { runJob } from "@/lib/jobs";
import { db } from "@/lib/db";
import { jobs } from "./jobs";

/** Ручной запуск задачи: npm run job -- sync | import | fulfillment | tracking | report | fx */
const name = process.argv[2];
if (!name || !jobs[name]) {
  console.log(`Использование: npm run job -- <${Object.keys(jobs).join("|")}>`);
  process.exit(1);
}
await runJob(name, jobs[name][1], jobs[name][0]);
await db.$disconnect();
