export function getKFactor(cdr, gamesPlayed) {
    if (gamesPlayed < 30)
        return 40;
    if (cdr >= 2400)
        return 10;
    return 20;
}
export function getExpectedScore(ratingA, ratingB) {
    return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}
export function calculateNewCdr(oldRating, opponentRating, score, gamesPlayed) {
    const kFactor = getKFactor(oldRating, gamesPlayed);
    const expected = getExpectedScore(oldRating, opponentRating);
    const after = Math.round(oldRating + kFactor * (score - expected));
    return {
        before: oldRating,
        after,
        delta: after - oldRating,
        kFactor,
        expectedScore: Number(expected.toFixed(3)),
    };
}
export function calculateCdrMatch(white, black, winner) {
    const whiteScore = winner === 'white' ? 1 : winner === 'black' ? 0 : 0.5;
    const blackScore = winner === 'black' ? 1 : winner === 'white' ? 0 : 0.5;
    return {
        white: calculateNewCdr(white.cdr, black.cdr, whiteScore, white.gamesPlayed),
        black: calculateNewCdr(black.cdr, white.cdr, blackScore, black.gamesPlayed),
    };
}
