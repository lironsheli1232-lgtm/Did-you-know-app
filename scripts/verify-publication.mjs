import {readFile} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
import {isDeepStrictEqual} from "node:util";

const expected = JSON.parse(await readFile("content/articles.json","utf8"));
const source = "https://lironsheli1232-lgtm.github.io/Did-you-know-app/content/articles.json";
const deadline = Date.now() + 90000;
let attempts = 0;
let published = false;

while (!published && Date.now() < deadline) {
  attempts++;
  try {
    const response = await fetch(source + "?publication-check=" + Date.now(),{
      cache:"no-store",signal:AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error("Pages HTTP " + response.status);
    const live = await response.json();
    const byId = new Map(live.articles.map(item=>[item.id,item]));
    published = byId.size === live.articles.length &&
      expected.articles.every(item=>isDeepStrictEqual(byId.get(item.id),item)) &&
      isDeepStrictEqual(live.reserve,expected.reserve);
    if (published) {
      console.log(JSON.stringify({published:true,records:live.articles.length,pagesReads:attempts}));
      break;
    }
    console.log("Pages is still serving a different archive");
  } catch (error) {
    console.log(error.message);
  }
  if (Date.now() + 6000 < deadline) await wait(6000);
  else break;
}
if (!published) {
  console.error(JSON.stringify({published:false,pagesReads:attempts}));
  process.exitCode=1;
}
