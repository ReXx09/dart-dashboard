// Only credited hits advance a player's target, including after undo.
const ShanghaiProgress = (() => {
  function target(player) {
    const hits = (player.throws || []).filter(dart => dart.points > 0).length;
    return hits === 20 ? 'Bull' : hits > 20 ? 'Fertig' : hits + 1;
  }

  function visit(player) {
    const darts = player.throws || [];
    const last = darts[darts.length - 1];
    return darts.slice(-3).filter(dart => dart.turnId === last.turnId);
  }

  return { target, visit };
})();

if (typeof module !== 'undefined') module.exports = ShanghaiProgress;
