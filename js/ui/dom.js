export function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function toast(msg, type = 'info', ms = 3600) {
  const host = document.getElementById('toast');
  const d = el('div', 'toast-item ' + type);
  d.textContent = msg;
  host.append(d);
  while (host.children.length > 2) host.firstChild.remove();
  setTimeout(() => {
    d.classList.add('out');
    setTimeout(() => d.remove(), 300);
  }, ms);
}

export function setupCanvas(cv, w, h) {
  const dpr = window.devicePixelRatio || 1;
  const W = Math.max(1, Math.round(w * dpr)), H = Math.max(1, Math.round(h * dpr));
  if (cv.width !== W || cv.height !== H) {
    cv.width = W;
    cv.height = H;
  }
  cv.style.width = w + 'px';
  cv.style.height = h + 'px';
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return g;
}

export const isTyping = (t) =>
  t && (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes(t.type)));

// Full-screen progress overlay for long jobs. Returns {progress(0..1), done()}.
let busyDepth = 0;
export function busy(text) {
  const box = document.getElementById('busy');
  const bar = document.getElementById('busy-bar');
  document.getElementById('busy-text').textContent = text;
  bar.style.width = '0%';
  box.hidden = false;
  busyDepth++;
  let closed = false;
  return {
    progress: (p) => (bar.style.width = Math.round(Math.max(0, Math.min(1, p)) * 100) + '%'),
    say: (t) => (document.getElementById('busy-text').textContent = t),
    done: () => {
      if (closed) return;
      closed = true;
      if (--busyDepth <= 0) {
        busyDepth = 0;
        box.hidden = true;
      }
    },
  };
}
