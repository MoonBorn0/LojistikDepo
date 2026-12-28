import React, { useEffect, useRef, useState } from 'react';

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const CLOCK_RE = /^\d{2}:\d{2}$/;

function toFiniteInteger(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  return Object.is(rounded, -0) ? 0 : rounded;
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function tokenizeDigitsFromRight(absStr) {
  const chars = Array.from(absStr);
  const tokens = [];
  let digitIndex = 0;
  for (let i = chars.length - 1; i >= 0; i -= 1) {
    const ch = chars[i];
    if (ch >= '0' && ch <= '9') {
      tokens.push({ type: 'digit', key: `d-${digitIndex}`, digit: Number(ch) });
      digitIndex += 1;
    } else {
      tokens.push({ type: 'sep', key: `s-${digitIndex}-${ch}`, ch });
    }
  }
  tokens.reverse();
  return tokens;
}

function RollingDigit({ digit }) {
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? digit : 0));
  const mountedRef = useRef(false);

  useEffect(() => {
    if (prefersReducedMotion()) {
      mountedRef.current = true;
      setShown(digit);
      return undefined;
    }
    if (!mountedRef.current) {
      mountedRef.current = true;
      if (digit === 0) return undefined;
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setShown(digit);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setShown(digit);
    return undefined;
  }, [digit]);

  return (
    <span className="rolling-digit">
      <span
        className="rolling-strip"
        style={{ transform: `translateY(-${shown * 10}%)` }}
      >
        {DIGITS.map((d) => (
          <span key={d} className="rolling-cell">{d}</span>
        ))}
      </span>
    </span>
  );
}

export function RollingNumber({ value, showDelta = false }) {
  const target = toFiniteInteger(value);
  const prevRef = useRef(target);
  const fadeTimerRef = useRef(null);
  const hideTimerRef = useRef(null);
  const [delta, setDelta] = useState(null);

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = target;

    if (!showDelta) return undefined;

    if (target === null) {
      clearTimeout(fadeTimerRef.current);
      clearTimeout(hideTimerRef.current);
      setDelta(null);
      return undefined;
    }

    if (prev === null || prev === target) return undefined;

    const diff = target - prev;
    const sign = diff > 0 ? '+' : '−';
    const text = `${sign}${Math.abs(diff).toLocaleString('tr-TR')}`;

    clearTimeout(fadeTimerRef.current);
    clearTimeout(hideTimerRef.current);
    setDelta({ text, fading: false });

    fadeTimerRef.current = setTimeout(() => {
      setDelta((cur) => (cur ? { ...cur, fading: true } : null));
    }, 4000);

    hideTimerRef.current = setTimeout(() => {
      setDelta(null);
    }, 4260);

    return undefined;
  }, [target, showDelta]);

  useEffect(() => () => {
    clearTimeout(fadeTimerRef.current);
    clearTimeout(hideTimerRef.current);
  }, []);

  if (target === null) {
    return <span className="rolling-num">—</span>;
  }

  const isNegative = target < 0;
  const absStr = Math.abs(target).toLocaleString('tr-TR');
  const tokens = tokenizeDigitsFromRight(absStr);
  const srText = target.toLocaleString('tr-TR');

  return (
    <span className="rolling-num">
      <span className="sr-only">{srText}</span>
      <span className="rolling-visual" aria-hidden="true">
        {isNegative && <span className="rolling-sign">−</span>}
        {tokens.map((tok) =>
          tok.type === 'digit' ? (
            <RollingDigit key={tok.key} digit={tok.digit} />
          ) : (
            <span key={tok.key} className="rolling-sep">{tok.ch}</span>
          )
        )}
      </span>
      {showDelta && delta && (
        <span
          className={`rolling-delta${delta.fading ? ' is-fading' : ''}`}
          aria-hidden="true"
        >
          {delta.text}
        </span>
      )}
    </span>
  );
}

function FlapTile({ digit }) {
  const [state, setState] = useState(() => ({
    curr: digit,
    prev: digit,
    flipKey: 0,
    flipping: false
  }));
  const timerRef = useRef(null);

  useEffect(() => {
    if (digit === state.curr) return undefined;

    clearTimeout(timerRef.current);

    if (prefersReducedMotion()) {
      setState({ curr: digit, prev: digit, flipKey: 0, flipping: false });
      return undefined;
    }

    const nextKey = state.flipKey + 1;
    setState({
      curr: digit,
      prev: state.curr,
      flipKey: nextKey,
      flipping: true
    });

    timerRef.current = setTimeout(() => {
      setState((s) =>
        s.flipKey === nextKey
          ? { curr: s.curr, prev: s.curr, flipKey: s.flipKey, flipping: false }
          : s
      );
    }, 340);

    return undefined;
  }, [digit, state.curr, state.flipKey]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  return (
    <div className="flap-tile" aria-hidden="true">
      <div className="flap-half is-top">
        <div className="flap-glyph">{state.curr}</div>
      </div>
      <div className="flap-half is-bottom">
        <div className="flap-glyph">{state.flipping ? state.prev : state.curr}</div>
      </div>
      {state.flipping && (
        <>
          <div key={`t-${state.flipKey}`} className="flap-leaf is-top-leaf">
            <div className="flap-glyph">{state.prev}</div>
          </div>
          <div key={`b-${state.flipKey}`} className="flap-leaf is-bottom-leaf">
            <div className="flap-glyph">{state.curr}</div>
          </div>
        </>
      )}
      <div className="flap-split" />
    </div>
  );
}

export function FlapClock({ label, date, speed, compact = false }) {
  const rawLabel = label === null || label === undefined ? '' : String(label).trim();
  const isClockTime = CLOCK_RE.test(rawLabel);

  const dateText = date ? String(date).trim() : '';
  const hasSpeed = speed !== null && speed !== undefined && speed !== '' && typeof speed !== 'boolean';
  const speedNum = hasSpeed ? Number(speed) : null;
  const speedLabel =
    speedNum !== null && Number.isFinite(speedNum) && speedNum !== 1
      ? speedNum === 0
        ? 'durdu'
        : `${speedNum}x`
      : '';
  const metaText = [dateText, speedLabel].filter(Boolean).join(' · ');

  if (!isClockTime) {
    return (
      <div className={`flap-clock${compact ? ' is-compact' : ''}`}>
        <div className="flap-plain">{rawLabel || '—'}</div>
        {!compact && metaText && <div className="flap-meta">{metaText}</div>}
      </div>
    );
  }

  return (
    <div className={`flap-clock${compact ? ' is-compact' : ''}`}>
      <div className="flap-tiles" aria-hidden="true">
        <div className="flap-pair">
          <FlapTile digit={rawLabel[0]} />
          <FlapTile digit={rawLabel[1]} />
        </div>
        <div className="flap-colon">:</div>
        <div className="flap-pair">
          <FlapTile digit={rawLabel[3]} />
          <FlapTile digit={rawLabel[4]} />
        </div>
      </div>
      {!compact && metaText && <div className="flap-meta">{metaText}</div>}
    </div>
  );
}
