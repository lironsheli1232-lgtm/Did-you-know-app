import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {earthquakeCandidates, isFact, publish} from "../generate-content.mjs";

const now = new Date("2026-12-11T12:00:00Z");
const source = "https://en.wikipedia.org/w/index.php?oldid=";
const item = index => ({
  topic:"Topic "+index,title:"עובדה "+index,fact:"טקסט בעברית לעובדה "+index,category:index%2 ? "science" : "sport",
  sources:[source+index],evidence:{anchor:"a specific claim",excerpt:"The source contains a specific claim in context.",sourceRevision:index,checkedOn:"2026-12-10"}
});
const base = {articles:[{id:"existing",title:"מאמר",body:["טקסט קיים"],date:"2026-12-01"}],
  reserve:[{id:"reserve",topic:"Topic 1",body:["תוכן בארכיון"]}],settings:{keep:true}};

test("publishes a bounded batch, preserves the archive, and is stable on reruns",()=>{
  const duplicate={...item(3),topic:"New topic",title:"כותרת אחרת"};
  const batch=[item(1),item(2),item(3),duplicate,null,{...item(4),sources:["https://example.org"]}];
  const result=publish(base,batch,{now,bootstrap:true});
  assert.equal(result.added.length,2);
  assert.deepEqual(result.database.articles[0],base.articles[0]);
  assert.equal(result.database.reserve,base.reserve);
  assert.equal(result.database.settings,base.settings);
  assert.equal(result.added[0].provenance.checkedOn,"2026-12-10");
  assert.deepEqual(result.rejected,{"duplicate-topic-title-text-or-source":2,"invalid-candidate":1,"missing-source-evidence":1});
  assert.equal(publish(result.database,batch,{now,bootstrap:true}).added.length,0);
});

test("recalculates the goal against the latest archive and limits the subsequent daily batch",()=>{
  const queue=Array.from({length:162},(_,i)=>item(i+2));
  const initial=publish(base,queue,{now,bootstrap:true});
  assert.equal(initial.added.length,150);
  assert.equal(initial.database.articles.filter(isFact).length,150);
  assert.equal(publish(initial.database,queue,{now}).added.length,0);
  const next = new Date("2026-12-12T12:00:00Z");
  const scheduled=publish(initial.database,queue,{now:next});
  assert.equal(scheduled.added.length,2);
  const parallelWrite={id:"human",topic:"Human contribution",title:"תוספת ידנית",body:["תוכן קיים חדש"]};
  const rebased=publish({...initial.database,articles:[...initial.database.articles,parallelWrite]},queue,{now:next});
  assert.ok(rebased.database.articles.includes(parallelWrite));
  assert.deepEqual(rebased.added,scheduled.added);
  assert.equal(publish(rebased.database,queue,{now:next}).added.length,0);
});

test("USGS creates a Hebrew fact only for a recent reviewed event with validated fields",()=>{
  const event = {id:"us123",properties:{mag:6.1,status:"reviewed",type:"earthquake",time:+now-86400000},
    geometry:{coordinates:[0,0,33.2]}};
  const candidates=earthquakeCandidates({type:"FeatureCollection",features:[
    event,{...event,id:"unreviewed",properties:{...event.properties,status:"automatic"}},
    {...event,id:"future",properties:{...event.properties,time:+now+1}},
    {...event,id:"negative",geometry:{coordinates:[0,0,-1]}}
  ]},now);
  assert.equal(candidates.length,1);
  assert.match(candidates[0].fact,/6\.1.*33/);
  assert.equal(publish(base,candidates,{now,origin:"usgs",limit:1}).added.length,1);
});

test("all checked editorial candidates have Hebrew text and a pinned source",async()=>{
  const queue=JSON.parse(await readFile(new URL("../editorial/verified-facts.json",import.meta.url),"utf8"));
  const result=publish({articles:[]},queue,{now,limit:queue.length});
  assert.deepEqual(result.rejected,{});
  assert.equal(result.added.length,queue.length);
  assert.ok(queue.length>=127);
  assert.equal(new Set(result.added.map(a=>a.category)).size,8);
});

test("daily publication caps each topic category and rejects items from a prior day",async()=>{
  const {publishFresh}=await import("../generate-content.mjs");
  const keys=["science","nature","spirit","history","sport","money","mind","space"];
  const createdOn="2026-12-11";
  const candidates=keys.flatMap((category,i)=>Array.from({length:6},(_,j)=>{
    const row=item(100+i*10+j);
    return {...row,category,createdOn,evidence:{...row.evidence,checkedOn:createdOn}};
  }));
  candidates.push({...item(500),createdOn:"2026-12-10"});
  const first=publishFresh(base,candidates,now);
  assert.equal(first.added.length,40);
  assert.deepEqual(Object.values(first.byCategory),Array(8).fill(5));
  assert.equal(first.rejected["not-created-and-checked-today"],1);
  assert.equal(publishFresh(first.database,candidates,now).added.length,0);
});


test("fresh batches can skip a day and require an excerpt tied to the pinned source", async () => {
  const {publishFresh} = await import("../generate-content.mjs");
  const createdOn = "2026-12-11";
  const empty = publishFresh(base, [], now);
  assert.equal(empty.database, base);
  assert.deepEqual(Object.values(empty.byCategory), Array(8).fill(0));

  const draft = item(7);
  const fresh = {...draft, createdOn, evidence:{...draft.evidence, checkedOn:createdOn}};
  const unsupported = {...fresh, evidence:{...fresh.evidence, excerpt:"An unrelated sentence"}};
  assert.deepEqual(publishFresh(base, [unsupported], now).rejected, {"missing-pinned-evidence":1});
  const wrongRevision = {...fresh, evidence:{...fresh.evidence, sourceRevision:8}};
  assert.deepEqual(publishFresh(base, [wrongRevision], now).rejected, {"missing-pinned-evidence":1});
  assert.equal(publishFresh(base, [fresh], now).added.length, 1);

  const archive = {...base, articles:[{...base.articles[0], previousTitles:[fresh.title]}]};
  assert.deepEqual(publishFresh(archive, [fresh], now).rejected, {"duplicate-topic-title-text-or-source":1});
});
