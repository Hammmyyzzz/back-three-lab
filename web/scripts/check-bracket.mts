// "Make your own bracket" logic (web/src/bracket.ts) against data/app_data.json: draws place positions 1-24 once
// with each top-8 pair split, favourites fill all 23 ties, share links round-trip, real results lock their tie.
// Run: node --experimental-strip-types scripts/check-bracket.mts .. (npm run check:bracket; CI runs it after the build).
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const root = process.argv[2] ?? "..";
const B = await import(pathToFileURL(`${root}/web/src/bracket.ts`).href);
const app = JSON.parse(readFileSync(`${root}/data/app_data.json`, "utf8"));
const b = app.bracket;
let fails = 0; const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
for (const drawN of [0, 1234, 2047]) {
  const draw = B.decodeDraw(drawN);
  const picks: Record<string, string> = {};
  for (let i = 0; i < 23; i++) {
    const t = B.buildTies(b, b.table, draw, picks)[i];
    picks[t.id] = t.pA >= 0.5 ? t.clubA : t.clubB;
  }
  const ties = B.buildTies(b, b.table, draw, picks);
  ok(ties.every((t: any) => t.winner), `draw ${drawN}: all 23 picked`);
  const pos = B.slotPositions(draw);
  const used = Object.values(pos).flat() as number[];
  ok(used.length === 24 && new Set(used).size === 24, `draw ${drawN}: positions 1-24 each used once`);
  ok([1, 2, 3, 4].every((k) => (pos[`0${k}`][0] + pos[`1${k}`][0]) === 4 * k - 1), `draw ${drawN}: each top-8 pair split across halves`);
  ok(pos["01"][0] === 1, `draw ${drawN}: position 1 in half 0`);
  const code = B.encodeBracket(b, b.table, drawN, ties);
  const back = B.decodeBracket(b, code);
  ok(back && back.drawN === drawN && JSON.stringify(back.picks) === JSON.stringify(picks), `draw ${drawN}: share code round trip (${code})`);
  const chance = ties.reduce((p: number, t: any) => p * B.pickChance(t), 1);
  ok(chance > 0 && chance < 1, `draw ${drawN}: chance ${B.oneIn(chance)}, champion ${ties[22].winner}`);
  // the model's chance is complementary
  // every pick carries a model chance between 0 and 1
  ok(ties.every((t: any) => t.pA > 0 && t.pA < 1), `draw ${drawN}: every tie has a model chance`);
}
ok(B.decodeBracket(b, "garbage") === null, "bad code rejected");
ok(B.decodeBracket(b, "1" + "0".repeat(24) + "000" + "00000000") === null, "repeated club rejected");
ok(B.oneIn(0.00002345) === "1 in 43,000", `oneIn: ${B.oneIn(0.00002345)}`);
// decided real ties lock: feed a fake played tie through legs (not written anywhere)
const draw = B.decodeDraw(0); const t0 = B.buildTies(b, b.table, draw, {})[0];
const legs = [{ round: "Playoffs", leg: 1, date: "2027-02-16", home: t0.clubA, away: t0.clubB, home_goals: 0, away_goals: 0, decided: "FT", status: "played" },
              { round: "Playoffs", leg: 2, date: "2027-02-24", home: t0.clubB, away: t0.clubA, home_goals: 1, away_goals: 1, decided: "PEN 3-4", status: "played" }];
const locked = B.buildTies({ ...b, legs }, b.table, draw, { [t0.id]: t0.clubB })[0];
ok(locked.locked && locked.winner === t0.clubA, `real shoot-out result locks the tie (${locked.winner})`);
console.log(fails ? `${fails} FAILURES` : "ALL PASS");
if (fails) process.exit(1);
