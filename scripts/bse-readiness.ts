// pnpm bse:readiness : what is still needed before the BSE layer can run against the real service.
import "dotenv/config";
import { bseReadiness } from "../server/bse";

const mark = { ready: "[ok]     ", missing: "[missing]", sandbox: "[sandbox]" } as const;
const items = bseReadiness(process.env);
for (const i of items) console.log(`${mark[i.status]} ${i.item.padEnd(20)} ${i.note}`);
const missing = items.filter((i) => i.status === "missing").length;
console.log(missing ? `\n${missing} item(s) still needed before real BSE UAT.` : "\nEverything needed for BSE is in place.");
