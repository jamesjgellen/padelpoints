/* Padel points engine. Scores are never stored as truth: they are always recalculated from the match results. */
(function (root) {
  const CFG = { version: 'v1', start: 1000, k0: 1, n0: 25, kmin: 0.06, cap: 0.12, partnerPull: 0.6, partnerMin: 5, styleWeight: 120, rankAfter: 5, chemCap: 0.03 };
  const sum = a => a.reduce((x, y) => x + y, 0);
  function checkSets(sets) {
    if (!sets.length) return 'Enter at least one set.';
    let a = 0, b = 0;
    for (let i = 0; i < sets.length; i++) {
      const [x, y] = sets[i];
      if (![x, y].every(v => Number.isInteger(v) && v >= 0)) return `Set ${i + 1}: enter both scores.`;
      if (a === 2 || b === 2) return 'The match was already won before the last set.';
      const hi = Math.max(x, y), lo = Math.min(x, y);
      const normal = (hi === 6 && lo <= 4) || (hi === 7 && (lo === 5 || lo === 6));
      const tiebreak = i === 2 && hi >= 10 && hi - lo >= 2 && (hi === 10 || hi - lo === 2);
      if (!normal && !tiebreak) return `Set ${i + 1}: ${x}-${y} isn't a finished padel set.`;
      x > y ? a++ : b++;
    }
    if (sets.length === 2 && a === b) return "It's one set each. Add the deciding set.";
    return null;
  }
  // A deciding tie-break (e.g. 10-7) counts as one game, so it doesn't swamp the real sets.
  const games = sets => sets.reduce((g, [x, y]) => Math.max(x, y) >= 10 ? [g[0] + (x > y), g[1] + (y > x)] : [g[0] + x, g[1] + y], [0, 0]);
  const pairKey = ids => [...ids].sort().join('|');
  const order = ms => ms.filter(m => !m.void).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq);
  function blank() { return { players: {}, pairs: {}, log: {} }; }
  const P = (s, id) => s.players[id] || (s.players[id] = { points: CFG.start, n: 0, recent: [], history: [] });
  function seedNew(s, team) {
    const v = team.map(id => P(s, id));
    [[0, 1], [1, 0]].forEach(([i, j]) => { if (v[i].n === 0 && v[j].n >= CFG.partnerMin) v[i].points = CFG.start + CFG.partnerPull * (v[j].points - CFG.start); });
  }
  const strength = (s, team) => sum(team.map(id => P(s, id).points)) / 2;
  function apply(s, m) {
    seedNew(s, m.teamA); seedNew(s, m.teamB);
    const A = strength(s, m.teamA), B = strength(s, m.teamB), exp = A / (A + B), [ga, gb] = games(m.sets), act = ga / (ga + gb), sur = act - exp, changes = {};
    if (m.type === 'competitive') {
      const next = [];
      [[m.teamA, 1], [m.teamB, -1]].forEach(([team, sg]) => team.forEach(id => {
        const p = P(s, id), raw = sg * sur;
        const slump = p.recent.length >= 2 && p.recent.every(v => v < -CFG.cap / 2);
        const guarded = raw < -CFG.cap && !slump, v = guarded ? -CFG.cap : raw;
        next.push([id, p, p.points * Math.exp((CFG.k0 / (1 + p.n / CFG.n0) * 0.5 + CFG.kmin) * v), raw, guarded]);
      }));
      next.forEach(([id, p, to, raw, guarded]) => {
        changes[id] = { from: p.points, to, guarded }; p.points = to; p.n++; p.recent = [...p.recent, raw].slice(-2); p.history.push({ matchId: m.id, date: m.date, points: to });
      });
      // Stop points creeping up: keep the average of everyone who has played at 1,000. Ratios, and so predictions, don't change.
      const all = Object.values(s.players).filter(p => p.n), f = CFG.start * all.length / sum(all.map(p => p.points)); all.forEach(p => { p.points *= f; });
      next.forEach(([id, p]) => { changes[id].to = p.points; p.history[p.history.length - 1].points = p.points; });
    }
    [[m.teamA, 1], [m.teamB, -1]].forEach(([team, sg]) => {
      const k = pairKey(team), r = s.pairs[k] || (s.pairs[k] = { ids: [...team].sort(), n: 0, wins: 0, extra: 0 });
      r.n++; r.wins += sg * (setsWon(m.sets)) > 0 ? 1 : 0; r.extra += sg * sur;
    });
    s.log[m.id] = { teamA: A, teamB: B, expected: exp, actual: act, changes };
  }
  /* How settled a score is: more matches, more different people, played recently. A guide, not a probability. */
  function confidence(matches, id, today) {
    const ms = order(matches).filter(m => m.type === 'competitive' && [...m.teamA, ...m.teamB].includes(id)), n = ms.length;
    if (!n) return { n, pct: 0, label: 'No score yet', ranked: false };
    const met = new Set(ms.flatMap(m => [...m.teamA, ...m.teamB])).size - 1, idle = Math.max(0, (Date.parse(today) - Date.parse(ms[n - 1].date)) / 864e5 - 60);
    const pct = Math.round(100 * n / (n + 8) * (0.7 + 0.3 * Math.min(1, met / 8)) * Math.pow(0.5, idle / 365));
    return { n, met, pct, label: pct < 40 ? 'Low' : pct < 65 ? 'Medium' : 'High', ranked: n >= CFG.rankAfter };
  }
  const setsWon = sets => sum(sets.map(([x, y]) => x > y ? 1 : -1));
  function replay(matches) { const s = blank(); order(matches).forEach(m => apply(s, m)); return s; }
  /* Style guesses: starting points only, not research findings. */
  function styleGuess(a, b) {
    if (!a || !b) return 0;
    let g = 0;
    if (a.side !== 'either' && b.side !== 'either') g += a.side !== b.side ? 0.01 : -0.015;
    g += a.role !== b.role ? 0.01 : -0.005;
    const lefty = a.hand === 'left' ? [a, b] : [b, a];
    if (a.hand !== b.hand && lefty[0].side !== 'left' && lefty[1].side !== 'right') g += 0.01;
    return Math.max(-CFG.chemCap, Math.min(CFG.chemCap, g));
  }
  /* Made before the result is known. Hidden from players and never changes anyone's points. */
  function predict(s, m, styleOf) {
    const t = JSON.parse(JSON.stringify(s)); seedNew(t, m.teamA); seedNew(t, m.teamB);
    const A = strength(t, m.teamA), B = strength(t, m.teamB), chem = team => {
      const r = s.pairs[pairKey(team)] || { n: 0, extra: 0 }, g = styleGuess(styleOf(team[0]), styleOf(team[1]));
      return (g * CFG.styleWeight + r.extra) / (CFG.styleWeight + r.n);
    };
    const skill = A / (A + B), ca = chem(m.teamA), cb = chem(m.teamB);
    return { version: CFG.version, skill, chemA: ca, chemB: cb, withChem: Math.max(0.02, Math.min(0.98, skill + ca - cb)) };
  }
  root.Engine = { CFG, confidence, checkSets, games, replay, predict, styleGuess, pairKey, order, setsWon };
  if (typeof module !== 'undefined') module.exports = root.Engine;
})(typeof window !== 'undefined' ? window : globalThis);
