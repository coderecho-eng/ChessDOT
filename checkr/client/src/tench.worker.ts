import { Chess, type Move } from 'chess.js';

type TenchStatus = 'playing' | 'checkmate' | 'stalemate' | 'draw' | 'invalid';
type TenchDifficulty = 'easy' | 'medium' | 'hard';
type PieceRole = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';

interface TenchRequest {
  id: number;
  type: 'position' | 'apply' | 'search';
  fen: string;
  move?: string;
  depth?: number;
  difficulty?: TenchDifficulty;
}

interface TenchResponse {
  id: number;
  type: 'position' | 'bestmove' | 'error';
  fen?: string;
  legalMoves?: string[];
  status?: TenchStatus;
  turnColor?: 'white' | 'black';
  checkSquare?: string;
  move?: string;
  message?: string;
}

interface TenchWorkerScope {
  onmessage: ((event: MessageEvent<TenchRequest>) => void) | null;
  postMessage(message: TenchResponse): void;
}

interface TranspositionEntry {
  depth: number;
  score: number;
  bound: 'exact' | 'lower' | 'upper';
  bestMove: string;
}

interface ScoredMove {
  move: Move;
  uci: string;
  score: number;
}

const VALUES: Record<PieceRole, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20_000,
};

// Classic Piece-Square Tables (oriented for White, rank 0 = rank 1? No, row 0 = rank 8!)
const PST_PAWN = [
  0, 0, 0, 0, 0, 0, 0, 0,
  50, 50, 50, 50, 50, 50, 50, 50,
  10, 10, 20, 30, 30, 20, 10, 10,
  5, 5, 10, 27, 27, 10, 5, 5,
  0, 0, 0, 24, 24, 0, 0, 0,
  5, -5, -10, 0, 0, -10, -5, 5,
  5, 10, 10, -20, -20, 10, 10, 5,
  0, 0, 0, 0, 0, 0, 0, 0,
];

const PST_KNIGHT = [
  -50, -40, -30, -30, -30, -30, -40, -50,
  -40, -20, 0, 0, 0, 0, -20, -40,
  -30, 0, 10, 15, 15, 10, 0, -30,
  -30, 5, 15, 20, 20, 15, 5, -30,
  -30, 0, 15, 20, 20, 15, 0, -30,
  -30, 5, 10, 15, 15, 10, 5, -30,
  -40, -20, 0, 5, 5, 0, -20, -40,
  -50, -40, -30, -30, -30, -30, -40, -50,
];

const PST_BISHOP = [
  -20, -10, -10, -10, -10, -10, -10, -20,
  -10, 0, 0, 0, 0, 0, 0, -10,
  -10, 0, 5, 10, 10, 5, 0, -10,
  -10, 5, 5, 10, 10, 5, 5, -10,
  -10, 0, 10, 10, 10, 10, 0, -10,
  -10, 10, 10, 10, 10, 10, 10, -10,
  -10, 5, 0, 0, 0, 0, 5, -10,
  -20, -10, -10, -10, -10, -10, -10, -20,
];

const PST_ROOK = [
  0, 0, 0, 0, 0, 0, 0, 0,
  5, 10, 10, 10, 10, 10, 10, 5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  -5, 0, 0, 0, 0, 0, 0, -5,
  0, 0, 0, 5, 5, 0, 0, 0,
];

const PST_QUEEN = [
  -20, -10, -10, -5, -5, -10, -10, -20,
  -10, 0, 0, 0, 0, 0, 0, -10,
  -10, 0, 5, 5, 5, 5, 0, -10,
  -5, 0, 5, 5, 5, 5, 0, -5,
  0, 0, 5, 5, 5, 5, 0, -5,
  -10, 5, 5, 5, 5, 5, 0, -10,
  -10, 0, 5, 0, 0, 0, 0, -10,
  -20, -10, -10, -5, -5, -10, -10, -20,
];

const PST_KING_MID = [
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -20, -30, -30, -40, -40, -30, -30, -20,
  -10, -20, -20, -20, -20, -20, -20, -10,
  20, 20, 0, 0, 0, 0, 20, 20,
  20, 30, 10, 0, 0, 10, 30, 20,
];

const PST_KING_END = [
  -50, -40, -30, -20, -20, -30, -40, -50,
  -30, -20, -10, 0, 0, -10, -20, -30,
  -30, -10, 20, 30, 30, 20, -10, -30,
  -30, -10, 30, 40, 40, 30, -10, -30,
  -30, -10, 30, 40, 40, 30, -10, -30,
  -30, -10, 20, 30, 30, 20, -10, -30,
  -30, -30, 0, 0, 0, 0, -30, -30,
  -50, -30, -30, -30, -30, -30, -30, -50,
];

const MATE = 30_000;
const MAX_QUIESCENCE_PLY = 10;
const workerScope = self as unknown as TenchWorkerScope;
const transpositionTable = new Map<string, TranspositionEntry>();

function pieceSquareBonus(role: PieceRole, rowIndex: number, file: number, color: 'w' | 'b', endgame: boolean): number {
  const tableRow = color === 'w' ? rowIndex : 7 - rowIndex;
  const idx = tableRow * 8 + file;
  switch (role) {
    case 'p': return PST_PAWN[idx];
    case 'n': return PST_KNIGHT[idx];
    case 'b': return PST_BISHOP[idx];
    case 'r': return PST_ROOK[idx];
    case 'q': return PST_QUEEN[idx];
    case 'k': return endgame ? PST_KING_END[idx] : PST_KING_MID[idx];
  }
}

function evaluate(chess: Chess): number {
  let score = 0;
  let nonPawnMaterial = 0;
  const board = chess.board();
  for (let r = 0; r < 8; r += 1) {
    for (let f = 0; f < 8; f += 1) {
      const piece = board[r][f];
      if (piece && piece.type !== 'p' && piece.type !== 'k') {
        nonPawnMaterial += VALUES[piece.type];
      }
    }
  }
  const endgame = nonPawnMaterial <= 2_600;
  for (let r = 0; r < 8; r += 1) {
    for (let f = 0; f < 8; f += 1) {
      const piece = board[r][f];
      if (!piece) continue;
      const value = VALUES[piece.type] + pieceSquareBonus(piece.type, r, f, piece.color, endgame);
      score += piece.color === 'w' ? value : -value;
    }
  }
  return chess.turn() === 'w' ? score : -score;
}

function moveOrderScore(move: Move): number {
  const victim = move.captured ? VALUES[move.captured] : move.isEnPassant() ? VALUES.p : 0;
  const attacker = VALUES[move.piece];
  const promotion = move.promotion ? VALUES[move.promotion] + 800 : 0;
  const checkBonus = move.san.includes('+') ? 80 : 0;
  return (victim ? victim * 16 - attacker : 0) + promotion + checkBonus;
}

function moveUci(move: Move): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

function orderedMoves(chess: Chess, capturesOnly = false, preferredMove = ''): Move[] {
  const moves = chess.moves({ verbose: true });
  return moves
    .filter((move) => !capturesOnly || move.isCapture() || move.isPromotion())
    .sort((left, right) => {
      const leftUci = moveUci(left);
      const rightUci = moveUci(right);
      if (leftUci === preferredMove) return -1;
      if (rightUci === preferredMove) return 1;
      return moveOrderScore(right) - moveOrderScore(left);
    });
}

function quiescence(chess: Chess, alpha: number, beta: number, ply: number): number {
  if (chess.isDraw()) return 0;
  const inCheck = chess.isCheck();
  if (!inCheck) {
    const standPat = evaluate(chess);
    if (standPat >= beta) return beta;
    alpha = Math.max(alpha, standPat);
  }
  if (ply >= MAX_QUIESCENCE_PLY) return evaluate(chess);

  const moves = orderedMoves(chess, !inCheck);
  if (moves.length === 0) {
    if (inCheck) return -MATE + ply;
    return chess.isStalemate() ? 0 : alpha;
  }
  for (const move of moves) {
    chess.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) });
    const score = -quiescence(chess, -beta, -alpha, ply + 1);
    chess.undo();
    if (score >= beta) return beta;
    alpha = Math.max(alpha, score);
  }
  return alpha;
}

function negamax(chess: Chess, depth: number, alpha: number, beta: number, ply: number, useQuiescence: boolean): number {
  if (chess.isDraw()) return 0;
  if (depth <= 0) return useQuiescence ? quiescence(chess, alpha, beta, 0) : evaluate(chess);

  const originalAlpha = alpha;
  const originalBeta = beta;
  const hash = chess.hash();
  const cached = transpositionTable.get(hash);
  if (cached && cached.depth >= depth) {
    if (cached.bound === 'exact') return cached.score;
    if (cached.bound === 'lower') alpha = Math.max(alpha, cached.score);
    else beta = Math.min(beta, cached.score);
    if (alpha >= beta) return cached.score;
  }

  const moves = orderedMoves(chess, false, cached?.bestMove);
  if (moves.length === 0) return chess.isCheck() ? -MATE + ply : 0;

  let best = -Infinity;
  let bestUci = '';
  for (const move of moves) {
    chess.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) });
    const score = -negamax(chess, depth - 1, -beta, -alpha, ply + 1, useQuiescence);
    chess.undo();
    if (score > best) {
      best = score;
      bestUci = moveUci(move);
    }
    alpha = Math.max(alpha, score);
    if (alpha >= beta) break;
  }
  transpositionTable.set(hash, {
    depth,
    score: best,
    bound: best <= originalAlpha ? 'upper' : best >= originalBeta ? 'lower' : 'exact',
    bestMove: bestUci,
  });
  return best;
}

function resolveDifficulty(request: TenchRequest): TenchDifficulty {
  if (request.difficulty === 'easy' || request.difficulty === 'medium' || request.difficulty === 'hard') {
    return request.difficulty;
  }
  const d = Number(request.depth);
  if (d >= 4) return 'hard';
  if (d >= 2) return 'medium';
  return 'easy';
}

function pickRandom<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

/**
 * Calibrated Tench difficulty levels:
 * - easy (~800 CDR): Depth 1, no quiescence, 30% intentional blunder chance, otherwise random top 4-5 moves.
 * - medium (~1400 CDR): Depth 2, mostly random top 2 moves, 10% slight positional inaccuracy chance.
 * - hard (~2000+ CDR): Depth 4 + Quiescence + Alpha-Beta + full PST, always plays the strongest move.
 */
function chooseBestMove(chess: Chess, difficulty: TenchDifficulty): string {
  transpositionTable.clear();
  const moves = orderedMoves(chess);
  if (moves.length === 0) return '0000';
  if (moves.length === 1) return moveUci(moves[0]);

  if (difficulty === 'hard') {
    let best = moves[0];
    let bestScore = -Infinity;
    let alpha = -Infinity;
    for (const move of moves) {
      chess.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) });
      const score = -negamax(chess, 3, -Infinity, -alpha, 1, true);
      chess.undo();
      if (score > bestScore) {
        bestScore = score;
        best = move;
      }
      alpha = Math.max(alpha, score);
    }
    return moveUci(best);
  }

  // Easy & Medium score every legal root move without alpha-beta cutoffs so we can sample realistic candidates.
  const searchDepth = difficulty === 'medium' ? 2 : 1;
  const useQuiescence = difficulty === 'medium';
  const scored: ScoredMove[] = [];
  for (const move of moves) {
    chess.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) });
    const score = chess.isCheckmate()
      ? MATE
      : chess.isDraw()
        ? 0
        : -negamax(chess, searchDepth - 1, -Infinity, Infinity, 1, useQuiescence);
    chess.undo();
    scored.push({ move, uci: moveUci(move), score });
  }
  scored.sort((a, b) => b.score - a.score);

  if (difficulty === 'easy') {
    // 30% intentional blunder chance: pick a noticeably weaker move from the lower half (or >= 150cp drop).
    if (Math.random() < 0.30 && scored.length > 3) {
      const bestScore = scored[0].score;
      const blunderCandidates = scored.filter((entry, idx) => idx >= 3 && entry.score <= bestScore - 120);
      if (blunderCandidates.length > 0) {
        // Favor realistic blunders rather than forced self-mates if there are enough choices.
        const nonMate = blunderCandidates.filter((entry) => entry.score > -MATE + 50);
        const pool = nonMate.length > 0 ? nonMate : blunderCandidates;
        return pickRandom(pool.slice(0, Math.min(8, pool.length))).uci;
      }
      const lowerHalf = scored.slice(Math.floor(scored.length / 2));
      return pickRandom(lowerHalf).uci;
    }

    // Otherwise randomly pick among top 4-5 moves (always playable and natural for beginners).
    const topCount = Math.min(scored.length, Math.random() < 0.5 ? 4 : 5);
    return pickRandom(scored.slice(0, topCount)).uci;
  }

  // Medium (~1400 CDR): 10% slight positional inaccuracy, 90% top 2 moves.
  if (Math.random() < 0.10 && scored.length > 2) {
    const bestScore = scored[0].score;
    const mildInaccuracies = scored.slice(2, Math.min(6, scored.length))
      .filter((entry) => entry.score > bestScore - 260 && entry.score > -MATE + 50);
    if (mildInaccuracies.length > 0) {
      return pickRandom(mildInaccuracies).uci;
    }
    return scored[Math.min(2, scored.length - 1)].uci;
  }

  const topTwo = scored.slice(0, Math.min(2, scored.length));
  return pickRandom(topTwo).uci;
}

function getStatus(chess: Chess): TenchStatus {
  if (chess.isCheckmate()) return 'checkmate';
  if (chess.isStalemate()) return 'stalemate';
  if (chess.isDraw()) return 'draw';
  return 'playing';
}

function getCheckSquare(chess: Chess): string | undefined {
  if (!chess.isCheck()) return undefined;
  for (const row of chess.board()) {
    const king = row.find((piece) => piece?.type === 'k' && piece.color === chess.turn());
    if (king) return king.square;
  }
  return undefined;
}

function positionResponse(chess: Chess, id: number, move?: string): TenchResponse {
  return {
    id,
    type: 'position',
    fen: chess.fen(),
    legalMoves: chess.moves({ verbose: true }).map((legal) => `${legal.from}${legal.to}${legal.promotion ?? ''}`),
    status: getStatus(chess),
    turnColor: chess.turn() === 'w' ? 'white' : 'black',
    checkSquare: getCheckSquare(chess),
    move,
  };
}

workerScope.onmessage = ({ data }) => {
  try {
    const chess = new Chess(data.fen);
    if (data.type === 'position') {
      workerScope.postMessage({ ...positionResponse(chess, data.id), move: undefined });
      return;
    }
    if (data.type === 'search') {
      const difficulty = resolveDifficulty(data);
      workerScope.postMessage({ id: data.id, type: 'bestmove', move: chooseBestMove(chess, difficulty) });
      return;
    }
    if (!data.move || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(data.move)) {
      throw new Error('Tench hamle biçimi geçersiz.');
    }
    const applied = chess.move({
      from: data.move.slice(0, 2),
      to: data.move.slice(2, 4),
      ...(data.move[4] ? { promotion: data.move[4] } : {}),
    });
    const uci = `${applied.from}${applied.to}${applied.promotion ?? ''}`;
    workerScope.postMessage(positionResponse(chess, data.id, uci));
  } catch (error) {
    workerScope.postMessage({
      id: data.id,
      type: 'error',
      message: error instanceof Error ? error.message : 'Tench worker işlemi başarısız oldu.',
    });
  }
};
