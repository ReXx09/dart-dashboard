// Shared by the server and both scoreboards. Only credited hits advance the target.
const Shanghai = (() => {
  function target(player) {
    const hits = (player.throws || []).filter(dart => dart.points > 0).length;
    return hits === 20 ? 'Bull' : hits > 20 ? 'Fertig' : hits + 1;
  }

  // The same points can mean S6, D3 or T2. Bare numbers represent singles.
  function manualSegment(body, points) {
    const field = Number(body.number ?? points);
    const multiplier = Number(body.multiplier ?? 1);
    let segment = String(body.segment || '').toUpperCase();
    if (!segment) {
      if (points === 0) return 'MISS';
      if (points === 50 && (field === 25 || field === 50)) return 'DBULL';
      segment = ' SDT'[multiplier] + String(field);
    }
    if (segment === 'MISS') return points === 0 ? segment : null;
    if (segment === 'DBULL') return points === 50 ? segment : null;
    if (segment === 'S25') return points === 25 ? segment : null;
    const match = /^([SDT])([1-9]|1[0-9]|20)$/.exec(segment);
    if (!match || Number(match[2]) * ('SDT'.indexOf(match[1]) + 1) !== points) return null;
    return segment;
  }

  function score(player, segment) {
    const goal = target(player);
    if (goal === 'Bull') return segment === 'DBULL' ? 50 : segment === 'S25' ? 25 : 0;
    const match = /^([SDT])(\d+)$/.exec(segment);
    if (!match || Number(match[2]) !== goal) return 0;
    return goal * ('SDT'.indexOf(match[1]) + 1);
  }

  function visit(player) {
    const darts = player.throws || [];
    const last = darts[darts.length - 1];
    return darts.slice(-3).filter(dart => dart.turnId === last.turnId);
  }

  function hint(player, game) {
    if (game.currentThrow !== 2 || game.status === 'leg-finished') return '';
    const darts = visit(player);
    if (darts.length !== 2 || darts.some(d => !d.points)) return '';
    const missing = [...'SDT'].filter(ring => !darts.some(d => d.segment.startsWith(ring)));
    const goal = target(player);
    if (missing.length !== 1 || (goal === 'Bull' && missing[0] === 'T')) return '';
    if (goal === 'Bull') return missing[0] === 'D' ? 'Doppelbull' : 'Bull';
    return missing[0] + goal;
  }

  function winners(state, boundary) {
    const { game, players } = state;
    const player = players[game.activePlayer];
    const darts = visit(player);
    if (game.currentThrow === 3 && darts.length === 3 && darts.every(d => d.points > 0)
        && new Set(darts.map(d => d.segment[0])).size === 3) {
      return { players: [player], reason: 'Shanghai' };
    }
    if (!boundary || game.throwRound < 7) return null;
    const high = Math.max(...players.map(p => p.totalScored));
    return { players: players.filter(p => p.totalScored === high), reason: 'Punktsieg' };
  }

  function nextPlayers(players, active) {
    return players.slice(active + 1).concat(players.slice(0, active));
  }

  function roundLabel(game) {
    return game.throwRound > 7 ? 'Stechen' : 'Runde ' + game.throwRound + '/7';
  }

  return { target, manualSegment, score, hint, winners, nextPlayers, roundLabel };
})();

if (typeof module !== 'undefined') module.exports = Shanghai;
