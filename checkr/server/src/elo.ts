export type MatchWinner = 'white' | 'black' | null;

export interface PlayerRatingInput {
  cdr: number;
  gamesPlayed: number;
}

export interface PlayerRatingChange {
  before: number;
  after: number;
  delta: number;
  kFactor: number;
  expectedScore: number;
}

export interface CdrMatchResult {
  white: PlayerRatingChange;
  black: PlayerRatingChange;
}

export function getKFactor(cdr: number, gamesPlayed: number): number {
  if (gamesPlayed < 30) return 40;
  if (cdr >= 2400) return 10;
  return 20;
}

export function getExpectedScore(ratingA: number, ratingB: number): number {
  return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}

export function calculateNewCdr(
  oldRating: number,
  opponentRating: number,
  score: 0 | 0.5 | 1,
  gamesPlayed: number,
): PlayerRatingChange {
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

export function calculateCdrMatch(
  white: PlayerRatingInput,
  black: PlayerRatingInput,
  winner: MatchWinner,
): CdrMatchResult {
  const whiteScore: 0 | 0.5 | 1 = winner === 'white' ? 1 : winner === 'black' ? 0 : 0.5;
  const blackScore: 0 | 0.5 | 1 = winner === 'black' ? 1 : winner === 'white' ? 0 : 0.5;

  return {
    white: calculateNewCdr(white.cdr, black.cdr, whiteScore, white.gamesPlayed),
    black: calculateNewCdr(black.cdr, white.cdr, blackScore, black.gamesPlayed),
  };
}
