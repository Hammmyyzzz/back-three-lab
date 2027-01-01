import { useState } from "react";
import type { Simulation, WithAbsences } from "../types";
import { fmtDate, ordinal, pct } from "../data";
import { Absences } from "./Absences";
import { Club, HeroNum, Info, PageHead, heat } from "./ui";
import { href } from "../paths";

const VIEWS = [
  ["2026/27|live", "2026/27 live"],
  ["2025/26|preseason", "2025/26 pre-season"],
  ["2025/26|luck", "2025/26 luck"],
  ["2024/25|luck", "2024/25 luck"],
] as const;

/** Headline, standfirst and note for each view, worded from the data (same wording as the prototype). */
function words(sim: Simulation) {
  const T = sim.teams, n = sim.sims.toLocaleString();
  if (!T.length) return { title: `${n} simulated league phases`, line: "", lede: "", note: "", hero: null };
  if (sim.mode === "live") {
    const fav = T.slice().sort((a, b) => b.p_first - a.p_first)[0];
    const bubble = T.filter((t) => t.p_top8 > 0.25 && t.p_top8 < 0.75);
    return {
      title: `${fav.team} favourites to top the table`,
      hero: { value: pct(fav.p_first), label: "Top-of-table chance" },
      line: `Live table, remaining fixtures played ${n} times.`,
      lede: `The real table after ${sim.after ? fmtDate(sim.after) : "the latest matchday"}, then the ${sim.remaining} remaining fixtures played ${n} times with the tested goals model.${bubble.length ? ` ${bubble.map((t) => t.team).join(", ")}${bubble.length > 1 ? " are" : " is"} on the top-eight bubble.` : ""}`,
      note: `Sorted by top-eight chance. "Proj." is average final points across ${n} replays. Ratings stay fixed through the simulation.`,
    };
  }
  const fav = T[0], shock = T.slice().sort((a, b) => a.p_as_good - b.p_as_good)[0];
  const flop = T.slice().sort((a, b) => (b.actual_rank - b.rank_median) - (a.actual_rank - a.rank_median) || b.p_top8 - a.p_top8)[0];
  const note = `Sorted by top-eight chance. "Sim" is the median finish across ${n} replays. Clubs level on points are split by UEFA’s tiebreaks: goal difference, goals, away goals, wins, away wins, then their opponents’ results. `;
  if (sim.mode === "preseason") return {
    title: `Pre-season 2025/26: ${fav.team} the favourites`,
    hero: { value: pct(fav.p_top8), label: `${fav.team}, top-eight chance` },
    line: `${shock.team} beat its odds most.`,
    lede: `Each club’s Elo going into the season, the real fixtures, and the Poisson model, replayed ${n} times. ${shock.team} beat its odds the most: it finished ${ordinal(shock.actual_rank)}, which happened in only ${pct(shock.p_as_good)} of simulations.`,
    note: note + "Clubs new to the competition start halfway between 1500 and the average 2024/25 rating of clubs from their league.",
  };
  return {
    title: `${flop.team} finished ${ordinal(flop.actual_rank)}; replays say ${ordinal(flop.rank_median)}`,
    hero: { value: pct(shock.p_as_good), label: `${shock.team}: replays as good` },
    line: `${sim.season} replayed with end-of-season ratings. ${shock.team} was luckiest.`,
    lede: `Ratings here are each club’s Elo at the end of ${sim.season}, a measure of how good it really was. ${shock.team} was the luckiest: finishing ${ordinal(shock.actual_rank)} or better happened in only ${pct(shock.p_as_good)} of ${n} replays.`,
    note: note + "End-of-season ratings include knockout results, so deep runs raise a club’s rating.",
  };
}

/** The live run with known absences folded in: the same teams with the adjusted chances (simulate.py `with_absences`). */
function withAbsences(sim: Simulation, wa: WithAbsences): Simulation {
  const teams = sim.teams.map((t) => (wa.live[t.team] ? { ...t, ...wa.live[t.team] } : t))
    .sort((a, b) => b.p_top8 - a.p_top8 || b.mean_pts - a.mean_pts);
  return { ...sim, teams };
}

/** Key, column heads and one row per club. `tested` (live view with known absences): the tested top-eight chance
 *  beside the main one, smaller. */
function SimTable({ sim, tested }: { sim: Simulation; tested?: Record<string, number> }) {
  const live = sim.mode === "live";
  return (
    <>
      <p className="keyline">
        <span><i className="top8" />Top 8: last 16</span>
        <span><i className="po" />9th–24th: play-off</span>
        <span><i className="out" />25th+: out</span>
      </p>
      <div className={`sim-head${tested ? " with-tested" : ""}`} aria-hidden="true">
        <span>Club</span>
        <span className="scale"><span>0%</span><span>50%</span><span>100%</span></span>
        <span className="n">{tested ? "Top 8 with known absences" : "Top 8"}</span>
        {tested && <span className="n tested-col">Tested</span>}
        <span className="proj">{live ? "Now · proj. pts" : "Real · simulated"}</span>
      </div>
      {sim.teams.map((t) => (
        <div className={`simrow${tested ? " with-tested" : ""}`} key={t.team}>
          <span className="team"><Club team={t.team} /></span>
          <span className="bar" role="img" aria-label={`Top eight ${pct(t.p_top8)}, play-off ${pct(t.p_playoff)}, out ${pct(t.p_out)}`}>
            <i className="top8" style={{ width: pct(t.p_top8, 1) }} />
            <i className="po" style={{ width: pct(t.p_playoff, 1) }} />
            <i className="out" style={{ width: pct(t.p_out, 1) }} />
          </span>
          <span {...heat(t.p_top8, "n strong")}>{pct(t.p_top8)}</span>
          {tested && <span className="n tested-col" title="Tested model, without the absences">{pct(tested[t.team] ?? 0)}</span>}
          <span className="muted">{live ? `Now ${ordinal(t.rank_now ?? 0)}, ${t.pts_now} pts · proj. ${t.mean_pts.toFixed(1)}` : `Real ${ordinal(t.actual_rank)} · sim ${ordinal(t.rank_median)}`}</span>
        </div>
      ))}
    </>
  );
}

const PAST = VIEWS.slice(1);

export function Simulator({ sims, absences, absencesNote }: { sims: Record<string, Simulation>; absences?: WithAbsences; absencesNote?: string }) {
  const [pastKey, setPastKey] = useState<string>(PAST[0][0]);
  const tested = sims[VIEWS[0][0]];
  // Known absences are the headline when published (spec round 5 B4); the tested chance sits beside them.
  const live = absences ? withAbsences(tested, absences) : tested;
  const testedTop8 = absences ? Object.fromEntries(tested.teams.map((t) => [t.team, t.p_top8])) : undefined;
  const w = words(live);
  const past = sims[pastKey];
  const pw = words(past);
  return (
    <section>
      <PageHead num={w.hero && <HeroNum tone="accent" value={w.hero.value} label={absences ? `${w.hero.label}, with known absences` : w.hero.label} />}>
      <h1>{w.title}</h1>
      <p className="lede head-row">{w.line}<Info label="About this view">{w.lede} {w.note} Each bar splits the simulated finishes into the three outcomes.
        {absences && " The main figures include every listed absence (an adjustment, not part of the tested model); the tested model's top-eight chance is beside them."}</Info></p>
      </PageHead>
      {!absences && absencesNote && <p className="abs-note">{absencesNote}</p>}
      <SimTable sim={live} tested={testedTop8} />
      <p className="note">Model estimates from the tested goals model; ratings stay fixed through each run. <a href={href("methods")}>Methods</a></p>
      {absences && (
        <Absences w={absences} runs={`${tested.sims.toLocaleString()} league phases`}
          minNote="The main column above includes these absences; the smaller column is the tested model without them." />
      )}

      <h2 className="section-rule gap">Past seasons</h2>
      <p className="lede">Finished seasons replayed, to see who rode their luck.</p>
      <div className="controls" role="group" aria-label="Past season">
        {PAST.map(([k, label]) => (
          <button key={k} className="chip" aria-pressed={k === pastKey} onClick={() => setPastKey(k)}>{label}</button>
        ))}
      </div>
      <h3 className="head-row">{pw.title}<Info label="About this replay">{pw.line} {pw.lede} {pw.note}</Info></h3>
      <SimTable sim={past} />
    </section>
  );
}
