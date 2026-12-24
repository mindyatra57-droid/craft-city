// HUD: chips, meters, toolbar, sheets, toasts.
import { fmtMoney, fmtNum, pad2, clamp01 } from './util.js';
import { TOOLS } from './world.js';
import { lightEnv } from './render.js';

const ICONS = {
  road: '<path d="M7.6 20.4 10 3.6"/><path d="M16.4 20.4 14 3.6"/><path d="M12 6.4v2.6M12 11.6v2.6M12 16.8v2.4"/>',
  res: '<path d="M4 11.6 12 4.6l8 7"/><path d="M6.2 10.6V20h11.6v-9.4"/><path d="M10.4 20v-4.6h3.2V20"/>',
  com: '<path d="M4 9.4h16"/><path d="M5.4 9.4 6.6 5h10.8l1.2 4.4"/><path d="M5.8 9.4V20h12.4V9.4"/><path d="M9.6 20v-5.2h4.8V20"/>',
  ind: '<path d="M4 20v-8.6l4.6 2.5v-2.5l4.6 2.5V9.2h6.4V20z"/><path d="M18.4 9.2V5.2"/>',
  power: '<path d="M13.4 3 6.6 13.4h4.2l-1 7.6 6.9-10.6h-4.2z"/>',
  water: '<path d="M12 3.6s-6.2 6.9-6.2 10.4a6.2 6.2 0 0 0 12.4 0C18.2 10.5 12 3.6 12 3.6z"/>',
  park: '<circle cx="12" cy="9.2" r="4.6"/><path d="M12 13.8V20"/><path d="M9.4 20h5.2"/>',
  bulldoze: '<path d="M5.6 5.6 18.4 18.4M18.4 5.6 5.6 18.4"/>',
};

export class UI {
  constructor(handlers) {
    this.h = handlers;
    this.el = {
      money: document.getElementById('money'),
      chipMoney: document.getElementById('chip-money'),
      pop: document.getElementById('pop'),
      date: document.getElementById('date'),
      daydot: document.getElementById('daydot'),
      barPower: document.getElementById('bar-power'),
      valPower: document.getElementById('val-power'),
      barWater: document.getElementById('bar-water'),
      valWater: document.getElementById('val-water'),
      barMood: document.getElementById('bar-mood'),
      valMood: document.getElementById('val-mood'),
      meterMood: document.querySelector('.meter[data-k="mood"]'),
      meterPower: document.querySelector('.meter[data-k="power"]'),
      hint: document.getElementById('hint'),
      toast: document.getElementById('toast'),
      toolbar: document.getElementById('toolbar'),
      speed: document.getElementById('btn-speed'),
      menu: document.getElementById('sheet-menu'),
      help: document.getElementById('sheet-help'),
      confirm: document.getElementById('sheet-confirm'),
      stats: document.getElementById('sheet-stats'),
      saveState: document.getElementById('save-state'),
      install: document.getElementById('btn-install'),
    };
    this.selected = null;
    this.buildToolbar();
    this.wire();
    this._toastTimer = 0;
  }

  buildToolbar() {
    const frag = document.createDocumentFragment();
    for (const tool of TOOLS) {
      const b = document.createElement('button');
      b.className = 'tool' + (tool.id === 'bulldoze' ? ' danger' : '');
      b.dataset.id = tool.id;
      b.type = 'button';
      b.setAttribute('aria-label', `${tool.label}, ${fmtMoney(tool.cost)}`);
      const demand = ['res', 'com', 'ind'].includes(tool.id) ? `<i class="dmd" data-dmd="${tool.id}"></i>` : '';
      b.innerHTML = `${demand}<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[tool.id]}</svg>
        <span class="lbl">${tool.label}</span>
        <span class="cst">${fmtMoney(tool.cost)}</span>`;
      b.addEventListener('click', () => this.h.onTool(tool.id));
      frag.appendChild(b);
    }
    this.el.toolbar.appendChild(frag);
  }

  wire() {
    this.el.speed.addEventListener('click', () => this.h.onSpeed());
    document.getElementById('btn-menu').addEventListener('click', () => this.openMenu());
    document.getElementById('btn-close-menu').addEventListener('click', () => this.close('menu'));
    document.getElementById('btn-close-help').addEventListener('click', () => this.close('help'));
    document.getElementById('btn-help').addEventListener('click', () => {
      this.close('menu');
      this.el.help.hidden = false;
    });
    document.getElementById('btn-save').addEventListener('click', () => this.h.onSave());
    document.getElementById('btn-new').addEventListener('click', () => this.askNewCity());
    document.getElementById('btn-cancel').addEventListener('click', () => {
      this.el.confirm.hidden = true;
    });
    document.getElementById('btn-confirm').addEventListener('click', () => {
      this.el.confirm.hidden = true;
      this.h.onNewCity();
    });
    for (const sheet of [this.el.menu, this.el.help, this.el.confirm]) {
      sheet.addEventListener('click', (e) => {
        if (e.target === sheet) sheet.hidden = true;
      });
    }
  }

  askNewCity() {
    this.close('menu');
    this.el.confirm.hidden = false;
  }

  openMenu(state) {
    this.el.menu.hidden = false;
    this.renderStats(state);
  }

  close(which) {
    if (which === 'menu') this.el.menu.hidden = true;
    if (which === 'help') this.el.help.hidden = true;
  }

  renderStats(state) {
    if (!state) return;
    const s = state.stats;
    const rows = [
      ['Day', `${state.day}`],
      ['Population', fmtNum(s.pop)],
      ['Jobs', fmtNum(s.jobs)],
      ['Buildings', fmtNum(s.buildings)],
      ['Daily balance', `${s.net >= 0 ? '+' : ''}${fmtMoney(s.net)}`],
      ['Happiness', `${Math.round(s.happiness)}%`],
      ['Treasury', fmtMoney(state.money)],
      ['Debt', state.debt > 0 ? fmtMoney(state.debt) : 'none'],
    ];
    this.el.stats.innerHTML = rows
      .map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`)
      .join('');
  }

  setTool(id) {
    this.selected = id;
    for (const b of this.el.toolbar.children) b.classList.toggle('sel', b.dataset.id === id);
    const tool = TOOLS.find((t) => t.id === id);
    if (tool) {
      this.el.hint.textContent = `${tool.label} · ${fmtMoney(tool.cost)} · tap the map`;
    } else {
      this.el.hint.textContent = 'Tap a tool below, then tap the map';
    }
    this.showHint();
  }

  showHint() {
    this.el.hint.style.opacity = '1';
    clearTimeout(this._hintTimer);
    this._hintTimer = setTimeout(() => {
      this.el.hint.style.opacity = '0';
    }, 8000);
  }

  toast(msg, ms = 1900) {
    const t = this.el.toast;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  update(state, env) {
    const s = state.stats;
    this.el.money.textContent = fmtMoney(state.money);
    this.el.chipMoney.classList.toggle('neg', state.money < 0);
    this.el.pop.textContent = fmtNum(s.pop);
    this.el.date.textContent = `Day ${state.day} · ${pad2(Math.floor(state.hour))}:${pad2(Math.floor((state.hour % 1) * 60))}`;
    this.el.daydot.classList.toggle('night', env.night > 0.5);

    const pw = s.powerCap > 0 ? s.powerUsed / s.powerCap : 0;
    this.el.barPower.style.width = `${clamp01(pw) * 100}%`;
    this.el.valPower.textContent = `${s.powerUsed}/${s.powerCap}`;
    this.el.meterPower.classList.toggle('full', s.powerCap > 0 && s.powerUsed >= s.powerCap);

    const wt = s.waterCap > 0 ? s.waterUsed / s.waterCap : 0;
    this.el.barWater.style.width = `${clamp01(wt) * 100}%`;
    this.el.valWater.textContent = `${s.waterUsed}/${s.waterCap}`;

    this.el.barMood.style.width = `${clamp01(s.happiness / 100) * 100}%`;
    this.el.valMood.textContent = `${Math.round(s.happiness)}`;
    this.el.meterMood.classList.toggle('low', s.happiness < 45);

    for (const [id, v] of [['res', s.demandR], ['com', s.demandC], ['ind', s.demandI]]) {
      const bar = this.el.toolbar.querySelector(`.dmd[data-dmd="${id}"]`);
      if (bar) bar.style.transform = `scaleX(${Math.max(0.02, clamp01(v))})`;
    }

    const label = state.speed === 0 ? '❚❚' : `${state.speed}×`;
    this.el.speed.textContent = label;
    if (!this.el.menu.hidden) this.renderStats(state);
  }

  setSaveState(text) {
    this.el.saveState.textContent = text;
  }

  showInstall(show) {
    this.el.install.hidden = !show;
  }
}
