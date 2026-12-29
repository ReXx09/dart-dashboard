const Shanghai = (() => {
  const { target, visit } = typeof module !== 'undefined' ? require('./progress') : ShanghaiProgress;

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

  function nextPlayers(players, active) {
    return players.slice(active + 1).concat(players.slice(0, active));
  }

  function roundLabel(game) {
    return game.throwRound > 7 ? 'Stechen' : 'Runde ' + game.throwRound + '/7';
  }

  return { target, hint, nextPlayers, roundLabel };
})();

if (typeof module !== 'undefined') module.exports = Shanghai;
