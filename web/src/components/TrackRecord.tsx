import type { CalibrationBin, LoggedPrediction, TrackRecord as TR } from "../types";
import { fmtDate, lc, num, pct } from "../data";
import { Scroll } from "./Scroll";
import { Figure, useWidth } from "./charts";
import { Club, HeroNum, Info, PageHead, heat } from "./ui";
import { href } from "../paths";

const pc = (v: number) => `${Math.round(v * 100)}%`;
const r3 = (v: number) => v.toFixed(3);
const OUT = { H: "Home win", D: "Draw", A: "Away win" } as const;
/** No verdict on the model against Elo before this many scored forecasts, no calibration chart before CAL_MIN (spec round 5 D1, D3). */
const VERDICT_MIN = 50, CAL_MIN = 100;
/** The measure's name on the page; "RPS" (ranked probability score) on hover, the details on Methods (spec round 5 D2). */
const ERR = "Forecast error";
function ErrName({ short = false }: { short?: boolean }) {
  return <abbr title="RPS: ranked probability score. Details on the Methods page.">{short ? "Error" : ERR}</abbr>;
}

/** Predicted probability (x) against how often it happened (y), one dot per 10% bin. */
function Calibration({ model, baseline, empty }: { model: CalibrationBin[]; baseline: CalibrationBin[]; empty: boolean }) {
  const [ref, w] = useWidth<HTMLDivElement>(640);
  const size = Math.min(w, 520);
  const m = { l: 66, r: 24, t: 22, b: 46 };
  const iw = size - m.l - m.r, ih = Math.round(size * 0.78) - m.t - m.b;
  const x = (v: number) => m.l + v * iw, y = (v: number) => m.t + (1 - v) * ih;
  const grid = [0, 0.2, 0.4, 0.6, 0.8, 1];
  const r = (n: number) => Math.max(3.5, Math.min(11, 2.5 + Math.sqrt(n) * 1.6));
  return (
    <div ref={ref}>
      <svg className="chart fixed" width={size} height={ih + m.t + m.b} viewBox={`0 0 ${size} ${ih + m.t + m.b}`} role="img"
        aria-label="Calibration: predicted probability against how often it happened, in 10% bins">
        {grid.map((g) => (
          <g key={g}>
            <line className="grid" x1={x(0)} x2={x(1)} y1={y(g)} y2={y(g)} />
            <text x={m.l - 8} y={y(g) + 4} textAnchor="end">{pc(g)}</text>
            <text x={x(g)} y={m.t + ih + 18} textAnchor="middle">{pc(g)}</text>
          </g>
        ))}
        <line className="baseline" x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} strokeDasharray="4 4" />
        <text className="axis-title" x={m.l + iw / 2} y={m.t + ih + 40} textAnchor="middle">Predicted probability</text>
        <text className="axis-title" x={12} y={m.t + ih / 2} textAnchor="middle" transform={`rotate(-90 12 ${m.t + ih / 2})`}>How often it happened</text>
        {baseline.filter((b) => b.n).map((b) => (
          <circle key={`b${b.lo}`} cx={x(b.mean_p!)} cy={y(b.freq!)} r={r(b.n)} className="ring-support" />
        ))}
        {model.filter((b) => b.n).map((b) => (
          <g key={`m${b.lo}`}>
            <circle cx={x(b.mean_p!)} cy={y(b.freq!)} r={r(b.n)} className="accent" fillOpacity={0.85} />
            <text className="lab" x={x(b.mean_p!) + r(b.n) + 4} y={y(b.freq!) - 4}>{b.n}</text>
          </g>
        ))}
        {empty && <text className="lab halo" x={m.l + iw / 2} y={m.t + ih / 2} textAnchor="middle">No logged match has been played yet</text>}
      </svg>
    </div>
  );
}

function Probs({ p, outcome }: { p: [number, number, number]; outcome: LoggedPrediction["outcome"] }) {
  return (
    <>
      {p.map((v, i) => {
        const hit = outcome === "HDA"[i];
        return <td key={i} {...heat(v, hit ? "n strong ink" : "n")}>{pct(v)}</td>;
      })}
    </>
  );
}

export function TrackRecord({ data }: { data: TR }) {
  const s = data.summary;
  const played = data.rows.filter((r) => r.outcome !== null);
  const pending = data.logged - data.scored;
  const started = data.first_logged_at ? fmtDate(data.first_logged_at.slice(0, 10)) : fmtDate(data.log_start);
  const firstDates = data.rows.filter((r) => r.round === data.first_round).map((r) => r.date).sort();
  const firstWhen = firstDates.length ? ` (${fmtDate(firstDates[0])}${firstDates.at(-1) !== firstDates[0] ? ` to ${fmtDate(firstDates.at(-1)!)}` : ""})` : "";
  const judged = data.scored >= VERDICT_MIN;
  const better = s && judged ? (s.rps < s.base_rps ? "better than" : s.rps > s.base_rps ? "worse than" : "level with") : null;
  const title = s && better
    ? `Model ${better} Elo after ${num(data.scored)} forecasts`
    : `Too early to judge: ${num(data.scored)} of ${VERDICT_MIN} forecasts scored`;

  return (
    <section>
      <PageHead num={<HeroNum value={num(data.logged)} label={`Logged · ${data.scored} played, ${pending} to come`} />}>
      <h1>{title}</h1>
      <p className="lede head-row">Every forecast saved before kick-off, never edited, scored against the result.
        <Info label="How the log works">
        Every forecast here was saved before kickoff by the scheduled workflow and is never edited afterwards: one row per
        fixture, the first time it was seen, only if the match was still to come. The log started on {started}, so its first
        matchday is {data.first_round}{firstWhen}. Nothing earlier is backfilled. Each forecast is scored against the result,
        next to the Elo-only baseline logged at the same moment.
        </Info>
      </p>
      </PageHead>

      <div className="figs">
        {s && <div className="fig"><b>{pct(s.accuracy)}</b><span>Right result · Elo {pct(s.base_accuracy)}</span></div>}
        {s && <div className="fig"><b>{r3(s.rps)}</b><span><ErrName /> (lower is better) · Elo {r3(s.base_rps)}
          <Info label="About the forecast error" end>The ranked probability score (RPS) of the whole home/draw/away forecast: 0 is
          perfect, lower is better. {judged ? "" : `No verdict until ${VERDICT_MIN} forecasts are scored: a few matchdays can flatter either model.`}
          {" "}<a href={href("methods")}>Methods</a> has the details.</Info></span></div>}
      </div>
      {!judged && (
        // Visible, not in a popover: until VERDICT_MIN forecasts are scored, every figure here is a small sample.
        <p className="note small-sample"><b>Small sample.</b> {num(data.scored)} of the {VERDICT_MIN} forecasts needed
          {" "}have been scored. Until {VERDICT_MIN} are, the accuracy and forecast error here can swing a lot from one
          {" "}matchday to the next, so read them as early signs, not a verdict.</p>
      )}

      {!played.length ? (
        // Before the first logged match is played there is nothing to score: say when that starts, not empty charts.
        <>
          <h2 className="section-rule head-row">First kick-off {firstDates.length ? fmtDate(firstDates[0]) : data.first_round}
            <Info label="What comes next">Once the first logged matches are played, this page adds the running accuracy and forecast error against
              Elo alone. A verdict waits for {VERDICT_MIN} scored forecasts, and the calibration chart (whether things the model gave 30% happened
              about 30% of the time) for {CAL_MIN}.</Info></h2>
        </>
      ) : (
        <>
          <h2 className="section-rule">Running score</h2>
          <Scroll>
            <table>
              <thead><tr><th>Match day</th><th>Round</th><th className="n">Matches</th><th className="n">So far</th>
                <th className="n">Accuracy</th><th className="n">Elo only</th><th className="n"><ErrName /></th><th className="n">Elo only</th></tr></thead>
              <tbody>
                {data.running.map((r) => (
                  <tr key={r.date}><td>{fmtDate(r.date)}</td><td>{r.round}</td><td className="n">{r.matches}</td><td className="n">{r.n}</td>
                    <td className="n"><b>{pct(r.accuracy)}</b></td><td className="n">{pct(r.base_accuracy)}</td>
                    <td className="n"><b>{r3(r.rps)}</b></td><td className="n">{r3(r.base_rps)}</td></tr>
                ))}
              </tbody>
            </table>
          </Scroll>

          <h2 className="section-rule">Calibration</h2>
          {data.scored < CAL_MIN ? <p className="muted">The calibration chart appears once {CAL_MIN} forecasts are scored ({num(data.scored)} so far).</p> : <>
          <Figure caption={<>Dots: model. Rings: Elo alone. On the dashed line = well calibrated.<Info label="About calibration">
            Each match gives three forecasts (home win, draw, away win), grouped in 10% bins by predicted probability. A well-calibrated
            model sits on the dashed line: things it gave 30% happen about 30% of the time. Solid dots: the model, labelled with the
            number of forecasts in the bin. Rings: Elo alone. Dot size grows with the count; bins with few forecasts are noisy.</Info></>}>
            <Calibration model={data.calibration.model} baseline={data.calibration.baseline} empty={false} />
          </Figure>
          <Scroll>
            <table>
              <thead><tr><th>Predicted</th><th className="n">Forecasts</th><th className="n">Average forecast</th><th className="n">Happened</th>
                <th className="n">Elo only: forecasts</th><th className="n">Happened</th></tr></thead>
              <tbody>
                {data.calibration.model.map((b, i) => {
                  const e = data.calibration.baseline[i];
                  return (
                    <tr key={b.lo}><td>{pc(b.lo)}–{pc(b.hi)}</td><td className="n">{b.n}</td>
                      <td className="n">{b.mean_p == null ? "–" : pc(b.mean_p)}</td><td className="n">{b.freq == null ? "–" : pc(b.freq)}</td>
                      <td className="n">{e.n}</td><td className="n">{e.freq == null ? "–" : pc(e.freq)}</td></tr>
                  );
                })}
              </tbody>
            </table>
          </Scroll>
          </>}
        </>
      )}

      <h2 className="section-rule">Every logged forecast</h2>
      {data.rows.length ? (
        <Scroll>
          <table>
            <thead>
              <tr className="group"><th /><th colSpan={4} className="n">Model</th><th colSpan={3} className="n">Elo only</th><th colSpan={4} /></tr>
              <tr><th className="pin">Match</th>
                <th className="n">Home</th><th className="n">Draw</th><th className="n">Away</th><th className="n" title="Goals the model expects each side to score; not shot-based xG">Exp. goals</th>
                <th className="n">Home</th><th className="n">Draw</th><th className="n">Away</th>
                <th>Result</th><th className="n"><ErrName short /></th><th className="n">Elo only</th><th>Logged</th></tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={`${r.round}|${r.home}|${r.away}`}>
                  <td className="pin team"><Club team={r.home} /> v <Club team={r.away} />
                    <small className="muted block">{fmtDate(r.date)} · {r.round}</small></td>
                  <Probs p={[r.p_home, r.p_draw, r.p_away]} outcome={r.outcome} />
                  <td className="n">{r.xg_home.toFixed(1)}–{r.xg_away.toFixed(1)}</td>
                  <Probs p={[r.base_p_home, r.base_p_draw, r.base_p_away]} outcome={r.outcome} />
                  <td>{r.outcome ? <>{r.home_goals}–{r.away_goals} <span className="muted">{OUT[r.outcome].toLowerCase()}</span></> : <span className="muted">to come</span>}</td>
                  <td className="n">{r.rps == null ? "–" : r3(r.rps)}</td><td className="n">{r.base_rps == null ? "–" : r3(r.base_rps)}</td>
                  <td className="muted" title={`code ${r.model_version}, data through ${r.data_version}`}>{fmtDate(r.logged_at.slice(0, 10))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      ) : <p className="muted">The first forecasts are logged by the next scheduled run, for {data.first_round}.</p>}

      <p className="note head-row">
        <span>Bold: the chance given to what happened. The log is append-only; a test fails if any row changes.</span>
        <Info label="About the columns">
        Model: {data.model}, the goals model chosen by walk-forward testing (see <a href={href("methods")}>Methods</a>). Baseline:
        the {lc(data.baseline)} model, the same Poisson maths with only the Elo gap and home advantage. Forecast error is the
        ranked probability score (RPS) of the whole home/draw/away forecast, 0 being perfect; accuracy counts how often the most likely
        result happened. Bold figures are the probability given to what actually happened. Each row keeps the time it was logged,
        the code version and the date of the latest result the model had seen (hover the logged date). The log is
        data/predictions_log.csv; a test fails if any row already in it changes.
        </Info>
      </p>
    </section>
  );
}
