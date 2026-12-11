import {readFile, writeFile, rename, rm} from "node:fs/promises";
import {createHash, randomUUID} from "node:crypto";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";

const categories = {
  science:"מדע וטכנולוגיה", nature:"טבע ובעלי חיים", spirit:"רוחניות", history:"היסטוריה וגאוגרפיה",
  sport:"ספורט", money:"כלכלה וכסף", mind:"פסיכולוגיה ותודעה", space:"חלל"
};
const target = 150;
const dailyLimit = 2;
const feed = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson";

export const isFact = entry => !entry.body?.length && typeof entry.fact === "string" && Boolean(entry.fact.trim());
const normalize = value => String(value ?? "").normalize("NFKD").toLowerCase()
  .replace(/\p{M}/gu,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();
const isoDay = time => new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Jerusalem",year:"numeric",month:"2-digit",day:"2-digit"}).format(time);
const stableId = topic => createHash("sha256").update("ajna:"+normalize(topic)).digest("hex").slice(0,20);

function validSource(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      && ((url.hostname === "en.wikipedia.org" && url.pathname === "/w/index.php" && /^\d+$/.test(url.searchParams.get("oldid") || ""))
        || (url.hostname === "earthquake.usgs.gov" && /^\/earthquakes\/eventpage\/[a-z0-9]+\/?$/i.test(url.pathname)));
  } catch {
    return false;
  }
}

function publicSource(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && url.pathname !== "/";
  } catch {
    return false;
  }
}

function pinnedEvidence(candidate) {
  const {sourceRevision, anchor, excerpt} = candidate.evidence || {};
  if (!/^\d+$/u.test(String(sourceRevision)) || typeof anchor !== "string" ||
      typeof excerpt !== "string") return false;
  const claim = normalize(anchor);
  return claim.length >= 12 && normalize(excerpt).includes(claim) &&
    candidate.sources.includes("https://en.wikipedia.org/w/index.php?oldid=" + sourceRevision);
}

function invalid(candidate, origin) {
  if (!candidate || typeof candidate !== "object") return "invalid-candidate";
  if (!Object.hasOwn(categories,candidate.category)) return "unknown-category";
  const daily = origin === "daily-editorial";
  if (!Array.isArray(candidate.sources) || !candidate.sources.length ||
      !candidate.sources.every(daily ? publicSource : validSource) || !candidate.evidence?.anchor) {
    return "missing-source-evidence";
  }
  if (daily && !pinnedEvidence(candidate)) return "missing-pinned-evidence";
  if (![candidate.topic,candidate.title,candidate.fact].every(t=>typeof t === "string" && t.trim())) return "missing-text";
  if (!/\p{Script=Hebrew}/u.test(candidate.title) || !/\p{Script=Hebrew}/u.test(candidate.fact) ||
      /[\uFFFD\u200B\uFEFF]|\p{Script=Arabic}/u.test(candidate.title+" "+candidate.fact)) return "invalid-hebrew-text";
  if (candidate.fact.trim().length > 900) return "over-short-fact-limit";
  return null;
}

function registry(database) {
  const seen = {topic:new Set(),title:new Set(),fact:new Set(),id:new Set(),source:new Set()};
  const remember = item => {
    for (const key of ["topic","title","id"]) if (item[key]) seen[key].add(normalize(item[key]));
    for (const title of item.previousTitles || []) seen.title.add(normalize(title));
    if (item.fact || item.teaser) seen.fact.add(normalize(item.fact || item.teaser));
    for (const source of item.sources || []) seen.source.add(source);
  };
  for (const item of [...database.articles,...(database.reserve || [])]) remember(item);
  return {seen,remember};
}

export function publish(database, queue, {now = new Date(), bootstrap = false, limit, origin = "editorial", perCategory} = {}) {
  if (!Array.isArray(database?.articles) || !Array.isArray(queue)) throw new Error("Invalid AJNA database or queue");
  const today = isoDay(now);
  const existing = database.articles.filter(isFact);
  const remaining = Math.max(0,target-existing.length);
  const todayCount = existing.filter(a=>a.date === today).length;
  const budget = limit ?? (remaining ? Math.min(remaining,bootstrap ? target : 25) : Math.max(0,dailyLimit-todayCount));
  const {seen,remember} = registry(database);
  const available = [];
  const rejected = {};
  for (const candidate of queue) {
    const issue = invalid(candidate, origin);
    if (issue) {
      rejected[issue] = (rejected[issue] || 0)+1;
      continue;
    }
    const id = stableId(candidate.topic);
    // Already published queue entries are expected on every scheduled run.
    if (seen.id.has(normalize(id))) continue;
    const duplicate = ["topic","title","fact"].some(k=>seen[k].has(normalize(candidate[k])))
      || candidate.sources.some(s=>seen.source.has(s));
    if (duplicate) {
      const reason = "duplicate-topic-title-text-or-source";
      rejected[reason] = (rejected[reason] || 0)+1;
      continue;
    }
    const entry = {
      id,date:today,type:"fact",category:categories[candidate.category],topic:candidate.topic,
      title:candidate.title.trim(),fact:candidate.fact.trim(),teaser:candidate.fact.trim(),
      body:[],sources:candidate.sources,sourceLanguage:"en",
      provenance:{kind:origin,checkedOn:candidate.evidence.checkedOn || today,...(candidate.evidence.sourceRevision
        ? {sourceRevision:candidate.evidence.sourceRevision} : {sourceEvent:candidate.evidence.anchor})}
    };
    available.push(entry);
    remember(entry);
  }
  const counts = new Map();
  for (const item of existing) counts.set(item.category,(counts.get(item.category) || 0)+1);
  const added = [];
  const eligible = available.length;
  const daily = new Map();
  for (const item of existing.filter(item=>item.date===today)) {
    daily.set(item.category,(daily.get(item.category)||0)+1);
  }
  while (added.length < budget && available.length) {
    available.sort((a,b)=>(counts.get(a.category)||0)-(counts.get(b.category)||0));
    const index = perCategory === undefined ? 0 : available.findIndex(x=>(daily.get(x.category)||0)<perCategory);
    if (index < 0) break;
    const [item] = available.splice(index,1);
    added.push(item);
    daily.set(item.category,(daily.get(item.category)||0)+1);
    counts.set(item.category,(counts.get(item.category)||0)+1);
  }
  return {added,rejected,eligible,queued:available.length,budget,
    database:added.length ? {...database,updatedAt:now.toISOString(),articles:[...database.articles,...added]} : database};
}

export function earthquakeCandidates(payload, now) {
  if (payload?.type !== "FeatureCollection" || !Array.isArray(payload.features)) return [];
  const date = new Intl.DateTimeFormat("he-IL",{timeZone:"UTC",dateStyle:"long"});
  return payload.features.flatMap(feature=>{
    const p = feature?.properties;
    const depth = feature.geometry?.coordinates?.[2];
    if (!p || p.type !== "earthquake" || p.status !== "reviewed" || !/^[a-z0-9]{3,40}$/i.test(feature.id || "") ||
        !Number.isFinite(p.mag) || p.mag < 5.5 || !Number.isFinite(depth) || depth < 0 ||
        !Number.isFinite(p.time) || p.time > +now || p.time < +now-7*86400000) return [];
    const url = "https://earthquake.usgs.gov/earthquakes/eventpage/"+feature.id;
    const magnitude = p.mag.toFixed(1);
    return [{
      topic:"USGS "+feature.id,category:"science",
      title:`רעידת אדמה במגניטודה ${magnitude} · ${date.format(p.time)}`,
      fact:`ב־${date.format(p.time)} נמדדה רעידת אדמה במגניטודה ${magnitude}, בעומק של כ־${Math.round(depth)} קילומטרים. המגניטודה מתארת את גודל הרעידה במקורה. המקום ועומק המוקד מוצגים בדוח המעודכן של הסקר הגאולוגי של ארצות הברית.`,
      sources:[url],evidence:{anchor:feature.id,checkedOn:isoDay(now)},time:p.time
    }];
  }).sort((a,b)=>b.time-a.time);
}

async function writeDatabase(file,data) {
  const temporary = file+"."+randomUUID()+".tmp";
  try {
    await writeFile(temporary,JSON.stringify(data,null,2)+"\n",{flag:"wx"});
    await rename(temporary,file);
  } finally {
    await rm(temporary,{force:true});
  }
}

async function cachedFeed(cache) {
  if (cache) {
    try { return {payload:JSON.parse(await readFile(cache,"utf8")),requests:0}; } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  const response = await fetch(feed,{signal:AbortSignal.timeout(12000)});
  if (!response.ok) throw new Error("USGS HTTP "+response.status);
  const payload = await response.json();
  if (cache) await writeFile(cache,JSON.stringify(payload));
  return {payload,requests:1};
}

export function publishFresh(database, candidates, now = new Date()) {
  if (!Array.isArray(candidates)) throw new Error("Invalid fresh fact batch");
  const today = isoDay(now);
  const todayOnly = candidates.filter(item=>item?.createdOn === today && item.evidence?.checkedOn === today);
  const result = publish(database,todayOnly,{now,limit:40,perCategory:5,origin:"daily-editorial"});
  if (todayOnly.length !== candidates.length) result.rejected["not-created-and-checked-today"]=candidates.length-todayOnly.length;
  result.byCategory = Object.fromEntries(Object.values(categories).map(category=>[category,
    result.database.articles.filter(item=>isFact(item) && item.date===today && item.category===category).length]));
  return result;
}

async function main() {
  const file=resolve(process.env.AJNA_DATABASE || "content/articles.json");
  const database=JSON.parse(await readFile(file,"utf8"));
  const now=new Date();
  const today=isoDay(now);
  const args=process.argv.slice(2);
  const flags=new Set(args);
  const freshAt=args.indexOf("--fresh-batch");
  const fresh=freshAt !== -1;
  if (fresh && !args[freshAt+1]) throw new Error("A fresh-batch JSON file is required");
  const evidence=JSON.parse(await readFile(fresh ? args[freshAt+1] : "editorial/verified-facts.json","utf8"));
  const opts={now,bootstrap:flags.has("--bootstrap"),
    ...(flags.has("--drain") ? {limit:evidence.length} : flags.has("--publish-one") ? {limit:1} : {})};
  let result=fresh ? publishFresh(database,evidence,now) : publish(database,evidence,opts);
  let externalRequests=0;
  let sourceFailure=null;
  const lastLive=database.articles.filter(a=>a.provenance?.kind==="usgs").map(a=>a.date).sort().at(-1);
  const canFetch = !lastLive || Date.parse(today)-Date.parse(lastLive)>=7*86400000;
  if (!fresh && flags.has("--live-feed") && !flags.has("--drain") && !flags.has("--offline") &&
      result.budget && !result.queued && canFetch && !result.added.length) {
    try {
      externalRequests=1;
      const response=await cachedFeed(process.env.AJNA_FEED_CACHE);
      externalRequests=response.requests;
      const live=earthquakeCandidates(response.payload,now);
      const fallback=publish(database,live,{now,limit:1,origin:"usgs"});
      fallback.rejected={...result.rejected,...fallback.rejected};
      result=fallback;
    } catch(error) {
      sourceFailure=error.message;
    }
  }
  if (result.added.length) await writeDatabase(file,result.database);
  const report={geminiRequests:0,externalRequests,added:result.added.length,
    rejected:result.rejected,retainedForLater:result.queued,
    facts:result.database.articles.filter(isFact).length,articles:result.database.articles.filter(a=>!isFact(a)).length,
    total:result.database.articles.length,sourceFailure,...(result.byCategory ? {byCategory:result.byCategory} : {})};
  console.log(JSON.stringify(report));
  if (sourceFailure) process.exitCode=1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
