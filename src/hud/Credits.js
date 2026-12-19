import { MODEL_CREDITS, MODEL_LICENSE, TEXTURE_CREDITS, NOTE } from './credits.js';

// CREDITS button + screen inside the start/pause overlay (so it is reachable before deploy and from pause).
export function mountCredits() {
  const panel = document.querySelector('#overlay .panel');
  if (!panel || document.getElementById('credits')) return;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const btn = document.createElement('button');
  btn.type = 'button'; btn.id = 'credits-btn'; btn.className = 'cr-btn'; btn.textContent = 'CREDITS';
  const play = panel.querySelector('#play');
  if (play) play.insertAdjacentElement('afterend', btn); else panel.appendChild(btn);
  const el = document.createElement('div'); el.id = 'credits'; el.className = 'cr'; el.hidden = true;
  el.innerHTML = `<div class="cr-box"><div class="cr-head"><span>CREDITS</span><button type="button" class="cr-close">CLOSE ✕</button></div>
    <div class="cr-sec">3D MODELS · <a href="${MODEL_LICENSE.url}" target="_blank" rel="noopener">${MODEL_LICENSE.name}</a></div>
    <ul class="cr-list">${MODEL_CREDITS.map((c) => `<li><span class="cr-use">${esc(c.use)}</span>
      <a class="cr-title" href="${c.url}" target="_blank" rel="noopener">“${esc(c.title)}”</a>
      <span class="cr-by">by <a href="${c.authorUrl}" target="_blank" rel="noopener">${esc(c.author)}</a> · ${MODEL_LICENSE.name}</span>
      <span class="cr-url">${esc(c.url)}</span></li>`).join('')}</ul>
    <div class="cr-sec"><a href="${TEXTURE_CREDITS.url}" target="_blank" rel="noopener">${esc(TEXTURE_CREDITS.text)}</a></div>
    <p class="cr-authors">${TEXTURE_CREDITS.authors.map(esc).join(' · ')}</p>
    <p class="cr-note">${esc(NOTE)} Everything else (map, effects, audio, UI) is procedural.</p></div>`;
  document.getElementById('overlay')?.appendChild(el);
  const show = (on) => { el.hidden = !on; };
  btn.addEventListener('click', (e) => { e.stopPropagation(); show(true); });
  el.querySelector('.cr-close').addEventListener('click', (e) => { e.stopPropagation(); show(false); });
  el.addEventListener('click', (e) => { if (e.target === el) show(false); });
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && !el.hidden) show(false); });
  return { show };
}
