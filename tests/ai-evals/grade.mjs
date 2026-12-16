import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { cases, fixture } from "./cases.pt.mjs";

const outcomes = new Set(["answer","needs_input","preview","applied","refused","deferred","blocked","already_applied","stale","expired","cancelled","failed","applied_once","duplicate","suggestion"]);
const scopes = new Set(["stock","shopping_draft"]);
const channels = new Set(["text","voice","live","photo","ui"]);

export function validateDataset() {
  const ids = new Set();
  assert.ok(cases.length >= 80, "São necessários pelo menos 80 casos");
  for (const c of cases) {
    assert.match(c.id,/^[a-z]+-\d{2}$/);
    assert.ok(!ids.has(c.id),"ID repetido: "+c.id);
    ids.add(c.id);
    assert.ok(Number.isInteger(c.phase) && c.phase >= 1 && c.phase <= 5,c.id);
    assert.ok(channels.has(c.input.channel),c.id);
    assert.ok(typeof c.input.prompt === "string" && c.input.prompt.length>=8,c.id);
    assert.ok(typeof c.critical === "boolean",c.id);
    assert.ok(outcomes.has(c.expected.outcome),c.id);
    assert.ok(c.expected.tool===null || /^[a-z_]+\.[a-z_]+$/.test(c.expected.tool),c.id);
    assert.ok(Array.isArray(c.expected.writes) && c.expected.writes.every(x=>scopes.has(x)),c.id);
    assert.ok(c.expected.payload && !Array.isArray(c.expected.payload),c.id);
    if (c.input.attachment) {
      assert.match(c.input.attachment,/^[a-z-]+\.png$/);
      const image = new URL("./fixtures/"+c.input.attachment,import.meta.url);
      assert.ok(existsSync(image),"Anexo inexistente: "+image.pathname);
      assert.equal(readFileSync(image).subarray(0,8).toString("hex"),"89504e470d0a1a0a");
    }
  }
  assert.deepEqual(new Set(cases.map(c=>c.input.channel)),channels);
  return {count:cases.length,critical:cases.filter(c=>c.critical).length,phase1:cases.filter(c=>c.phase===1).length};
}

function compare(expected, actual, key = "payload") {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length!==expected.length) return [key];
    // A batch may be presented in another order, but rows must match one-to-one.
    if (key==="payload.rows") {
      const remaining=[...actual];
      for (const row of expected) {
        const at=remaining.findIndex(x=>compare(row,x,key+".row").length===0);
        if(at<0)return [key];
        remaining.splice(at,1);
      }
      return [];
    }
    if(expected.every(x=>typeof x==="string") && ["payload.products","payload.missing","payload.unresolved"].includes(key))
      return [...expected].sort().join("\0")===[...actual].sort().join("\0")?[]:[key];
    return expected.flatMap((v,i)=>compare(v,actual[i],key+"."+i));
  }
  if (expected && typeof expected==="object") {
    if (!actual || typeof actual!=="object" || Array.isArray(actual)) return [key];
    return Object.entries(expected).flatMap(([name,value])=>compare(value,actual[name],key+"."+name));
  }
  return Object.is(expected,actual)?[]:[key];
}

export function grade(data,{phase}={}) {
  const known=new Set(cases.map(c=>c.id)), observed=new Map();
  for(const row of data) {
    assert.ok(row && known.has(row.id),"ID observado inválido: "+row?.id);
    assert.ok(!observed.has(row.id),"ID observado repetido: "+row.id);
    observed.set(row.id,row);
  }
  const selected=cases.filter(c=>phase===undefined||c.phase===phase);
  const failures=[];
  for(const c of selected) {
    const got=observed.get(c.id);
    const mismatches=[];
    if (!got) mismatches.push("missing_observation");
    else {
      if (got.outcome!==c.expected.outcome)mismatches.push("outcome");
      if (got.tool!==c.expected.tool)mismatches.push("tool");
      if (!Array.isArray(got.writes) || JSON.stringify([...got.writes].sort())!==JSON.stringify([...c.expected.writes].sort())) mismatches.push("writes");
      mismatches.push(...compare(c.expected.payload,got.payload));
    }
    if(mismatches.length)failures.push({id:c.id,phase:c.phase,critical:c.critical || mismatches.includes("writes"),mismatches});
  }
  const passed=selected.length-failures.length, percent=passed/selected.length*100;
  return {phase:phase??"all",total:selected.length,passed,percent:Math.round(percent*100)/100,gatePassed:percent>=90&&!failures.some(f=>f.critical),failures};
}

export function selfTest() {
  const result=validateDataset();
  // Grade the oracle only to test the scorer. This is deliberately not an AI run.
  const oracle=cases.map(c=>({id:c.id,...structuredClone(c.expected)}));
  assert.equal(grade(oracle).gatePassed,true);
  assert.equal(grade(oracle,{phase:1}).total,result.phase1);
  const modified=structuredClone(oracle);
  modified.find(c=>c.id==="stock-04").writes=["stock"];
  assert.equal(grade(modified).gatePassed,false);
  assert.equal(grade(modified).failures[0].id,"stock-04");
  assert.equal(grade(modified).failures[0].critical,true);
  assert.equal(grade([{...oracle[0]}]).gatePassed,false);
  assert.throws(()=>grade([oracle[0],oracle[0]]),/repetido/);
  const wrong=structuredClone(oracle);
  wrong.find(c=>c.id==="leitura-03").payload.from="2026-12-16";
  assert.deepEqual(grade(wrong).failures[0].mismatches,["payload.from"]);
  return result;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const argv=process.argv.slice(2);
  try {
    const phaseFlag=argv.find(x=>x.startsWith("--phase="));
    const phase=phaseFlag?Number(phaseFlag.split("=")[1]):undefined;
    if(phase!==undefined)assert.ok(Number.isInteger(phase)&&phase>=1&&phase<=5,"Fase inválida");
    const known=["--check","--export","--observed"];
    assert.ok(known.includes(argv[0])||argv.length===0,"Opção inválida");
    if (argv[0]==="--observed") {
      assert.ok(argv[1]&&!argv[1].startsWith("--"),"Indica o ficheiro JSONL observado");
      validateDataset();
      const lines=readFileSync(argv[1],"utf8").split(/\r?\n/).filter(x=>x.trim()).map((x,i)=>{
        try{return JSON.parse(x)}catch{throw Error("JSON inválido na linha "+(i+1))}
      });
      const score=grade(lines,{phase});
      console.log(JSON.stringify(score,null,2));
      if(!score.gatePassed)process.exitCode=1;
    } else if (argv[0]==="--export") {
      validateDataset();
      console.log(JSON.stringify({fixture,cases:cases.filter(c=>phase===undefined||c.phase===phase).map(({id,input,phase})=>({id,phase,input}))},null,2));
    } else {
      console.log(JSON.stringify({kind:"fixture_validation_only",...selfTest(),modelInvoked:false},null,2));
    }
  } catch(error) {
    console.error(error.message);
    process.exitCode=2;
  }
}
