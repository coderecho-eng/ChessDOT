import { useEffect, useState } from 'react';

interface ShowcasePosition {
  name: string;
  move: string;
  evalText: string;
  fenBoard: string;
  highlight: [number, number][]; // [row, col]
}

const POSITIONS: ShowcasePosition[] = [
  {
    name: 'İtalyan Açılışı · Giuoco Piano',
    move: '4. c3',
    evalText: '+0.4',
    fenBoard: 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/2P2N2/PP1P1PPP/RNBQK2R',
    highlight: [[6, 2], [5, 2]],
  },
  {
    name: 'İspanyol Açılışı · Ruy Lopez',
    move: '3. Bb5',
    evalText: '+0.5',
    fenBoard: 'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R',
    highlight: [[7, 5], [3, 1]],
  },
  {
    name: 'Sicilya Savunması · Najdorf',
    move: '5... a6',
    evalText: '+0.2',
    fenBoard: 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R',
    highlight: [[1, 0], [2, 0]],
  },
];

const PIECE_MAP: Record<string, string> = {
  K: 'wK', Q: 'wQ', R: 'wR', B: 'wB', N: 'wN', P: 'wP',
  k: 'bK', q: 'bQ', r: 'bR', b: 'bB', n: 'bN', p: 'bP',
};

function expandFen(fenBoard: string): (string | null)[][] {
  return fenBoard.split('/').map((row) => {
    const cells: (string | null)[] = [];
    for (const ch of row) {
      const empty = Number(ch);
      if (Number.isInteger(empty) && empty > 0) {
        for (let i = 0; i < empty; i += 1) cells.push(null);
      } else {
        cells.push(PIECE_MAP[ch] ?? null);
      }
    }
    return cells;
  });
}

export function ShowcaseBoard() {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % POSITIONS.length);
    }, 5200);
    return () => window.clearInterval(timer);
  }, []);

  const current = POSITIONS[index];
  const rows = expandFen(current.fenBoard);
  const isHighlight = (r: number, c: number) =>
    current.highlight.some(([hr, hc]) => hr === r && hc === c);

  return (
    <div className="showcase-wrap" aria-hidden="true">
      <div className="showcase-glow" />
      <div className="showcase-board-frame">
        <div className="showcase-board">
          {rows.map((row, rIdx) =>
            row.map((piece, cIdx) => {
              const dark = (rIdx + cIdx) % 2 === 1;
              const hi = isHighlight(rIdx, cIdx);
              return (
                <div
                  key={`${rIdx}-${cIdx}`}
                  className={`showcase-sq ${dark ? 'dark' : 'light'} ${hi ? 'hl' : ''}`}
                >
                  {piece && <img src={`/pieces/${piece}.webp`} alt="" draggable={false} />}
                </div>
              );
            }),
          )}
        </div>
        <div className="showcase-caption">
          <div className="showcase-caption-left">
            <span className="showcase-eval mono">{current.evalText}</span>
            <span className="showcase-opening">{current.name}</span>
          </div>
          <span className="showcase-move mono">{current.move}</span>
        </div>
      </div>
      <div className="showcase-dots">
        {POSITIONS.map((pos, i) => (
          <button
            key={pos.name}
            type="button"
            className={i === index ? 'active' : ''}
            onClick={() => setIndex(i)}
            aria-label={pos.name}
          />
        ))}
      </div>
    </div>
  );
}
