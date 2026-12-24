function selectDailyHighscore(data, settings, now) {
  const tick = Math.floor(now / settings.intervalMs);
  const showCheckout = settings.mode === 'checkout' || (settings.mode === 'alternate' && tick % 2 === 0);
  const fallback = data && (showCheckout ? data.bestCheckout : data.best);
  const players = data && (showCheckout ? data.bestCheckoutPlayers : data.bestPlayers);
  const choices = Array.isArray(players) && players.length ? players : (fallback ? [fallback] : []);
  const rotation = settings.mode === 'alternate' ? Math.floor(tick / 2) : tick;
  return { showCheckout, best: choices.length ? choices[rotation % choices.length] : null };
}

if (typeof module !== 'undefined') module.exports = { selectDailyHighscore };
