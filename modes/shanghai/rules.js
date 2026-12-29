const { target, visit } = require('./progress');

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

module.exports = { target, manualSegment, score, winners };
