import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import './driver.css';

const CONFIRM_THRESHOLD = 0.88;
const THUMB_INSET = 3;
const FALLBACK_RESET_MS = 320;
const POINTER_CLICK_GUARD_MS = 350;

export function SlideToConfirm({
  label,
  busyLabel,
  disabled = false,
  disabledReason = '',
  busy = false,
  onConfirm
}) {
  const [progress, setProgress] = useState(busy ? 1 : 0);
  const [dragging, setDragging] = useState(false);

  const labelId = useId();
  const trackRef = useRef(null);
  const thumbRef = useRef(null);
  const dragRef = useRef(null);
  const confirmedRef = useRef(Boolean(busy));
  const wasBusyRef = useRef(Boolean(busy));
  const busyRef = useRef(Boolean(busy));
  const sawPointerDownRef = useRef(false);
  const fallbackTimerRef = useRef(null);
  const pointerGuardTimerRef = useRef(null);

  useEffect(() => {
    busyRef.current = Boolean(busy);
    if (busy) {
      wasBusyRef.current = true;
      confirmedRef.current = true;
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
      return;
    }

    if (wasBusyRef.current) {
      wasBusyRef.current = false;
      confirmedRef.current = false;
      setDragging(false);
      setProgress(0);
    }
  }, [busy]);

  useEffect(() => {
    if (disabled && !busy) {
      dragRef.current = null;
      confirmedRef.current = false;
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
      setDragging(false);
      setProgress(0);
    }
  }, [disabled, busy]);

  useEffect(() => () => {
    clearTimeout(fallbackTimerRef.current);
    clearTimeout(pointerGuardTimerRef.current);
  }, []);

  const isInactive = Boolean(disabled || busy);
  const displayProgress = busy ? 1 : progress;
  const displayText = busy
    ? (busyLabel || label)
    : disabled
      ? (disabledReason || label)
      : label;
  const labelOpacity = busy ? 1 : disabled ? 1 : Math.max(0, 1 - displayProgress * 1.4);

  const fireConfirmOnce = () => {
    if (isInactive || confirmedRef.current) return;
    confirmedRef.current = true;
    setDragging(false);
    setProgress(1);

    clearTimeout(fallbackTimerRef.current);
    fallbackTimerRef.current = setTimeout(() => {
      fallbackTimerRef.current = null;
      if (!busyRef.current) {
        confirmedRef.current = false;
        setProgress(0);
      }
    }, FALLBACK_RESET_MS);

    if (typeof onConfirm === 'function') {
      onConfirm();
    }
  };

  const schedulePointerGuardReset = () => {
    clearTimeout(pointerGuardTimerRef.current);
    pointerGuardTimerRef.current = setTimeout(() => {
      sawPointerDownRef.current = false;
      pointerGuardTimerRef.current = null;
    }, POINTER_CLICK_GUARD_MS);
  };

  const handlePointerDown = (e) => {
    if (isInactive || confirmedRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const trackEl = trackRef.current;
    const thumbEl = thumbRef.current;
    if (!trackEl || !thumbEl) return;

    const thumbWidth = thumbEl.offsetWidth || 52;
    const maxTravel = Math.max(1, trackEl.clientWidth - thumbWidth - THUMB_INSET * 2);

    clearTimeout(pointerGuardTimerRef.current);
    sawPointerDownRef.current = true;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      maxTravel,
      moved: false,
      progress: 0
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    setDragging(true);
  };

  const handlePointerMove = (e) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== e.pointerId) return;

    const dx = e.clientX - active.startX;
    if (Math.abs(dx) > 4) {
      active.moved = true;
    }

    const nextProgress = Math.max(0, Math.min(1, dx / active.maxTravel));
    active.progress = nextProgress;
    setProgress(nextProgress);
  };

  const finishPointerDrag = (e, cancelled) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== e.pointerId) return;

    dragRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture && e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}

    schedulePointerGuardReset();

    if (!cancelled && active.moved && active.progress >= CONFIRM_THRESHOLD) {
      fireConfirmOnce();
    } else {
      setDragging(false);
      setProgress(0);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      clearTimeout(pointerGuardTimerRef.current);
      sawPointerDownRef.current = false;
    }
  };

  const handleClick = (e) => {
    const fromPointer = sawPointerDownRef.current;
    sawPointerDownRef.current = false;
    clearTimeout(pointerGuardTimerRef.current);

    if (e.detail !== 0 || fromPointer) return;
    fireConfirmOnce();
  };

  const trackClass = [
    'drv-slide',
    dragging ? 'is-dragging' : '',
    busy ? 'is-busy' : '',
    disabled && !busy ? 'is-disabled' : ''
  ].filter(Boolean).join(' ');

  return (
    <div
      ref={trackRef}
      className={trackClass}
      style={{ '--drv-progress': displayProgress }}
      aria-busy={busy || undefined}
    >
      <div className="drv-slide-fill" aria-hidden="true" />
      <span
        id={labelId}
        className="drv-slide-label"
        style={{ opacity: labelOpacity }}
      >
        {displayText}
      </span>
      <button
        ref={thumbRef}
        type="button"
        className="drv-slide-thumb"
        disabled={isInactive}
        aria-label={label}
        aria-describedby={disabled && disabledReason ? labelId : undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointerDrag(e, false)}
        onPointerCancel={(e) => finishPointerDrag(e, true)}
        onKeyDown={handleKeyDown}
        onClick={handleClick}
      >
        {busy ? (
          <Check size={22} strokeWidth={2.5} aria-hidden="true" />
        ) : (
          <ArrowRight size={22} strokeWidth={2.25} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}

export default SlideToConfirm;
