import { useEffect, useRef } from 'react';

export default function LoginEarth() {
  const hostRef = useRef(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const canvas = document.createElement('canvas');
    const labelBox = document.createElement('div');
    canvas.className = 'login-earth-canvas';
    labelBox.className = 'login-earth-labels';
    host.append(canvas, labelBox);

    let disposed = false;
    let scene = null;
    let observer;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    (async () => {
      try {
        const { DunyaSahnesi } = await import('../dunya/sahne.js');
        if (disposed) return;
        scene = new DunyaSahnesi(canvas, labelBox, { hareketAzalt: reducedMotion });
        await scene.yukle();
        if (disposed) {
          scene.kapat();
          return;
        }
        canvas.classList.add('is-ready');
        observer = new ResizeObserver(() => scene?.boyutla());
        observer.observe(host);
      } catch (error) {
        console.warn('Dünya sahnesi yüklenemedi:', error);
        if (!disposed) host.classList.add('is-fallback');
      }
    })();

    return () => {
      disposed = true;
      observer?.disconnect();
      scene?.kapat();
      canvas.remove();
      labelBox.remove();
    };
  }, []);

  return <div className="login-earth" ref={hostRef} aria-hidden="true" />;
}
