/* p2i-core.js ── 共通基盤（名前空間・定数・ユーティリティ・イベントバス・設定ストア）
 * file:// で開けるよう ES Modules は使わず、window.P2I 名前空間に公開する。
 */
(function (global) {
  'use strict';

  const P2I = (global.P2I = global.P2I || {});

  // ── 定数 ───────────────────────────────────────────────────────────
  P2I.CONST = Object.freeze({
    DPI_MIN: 72,
    DPI_MAX: 1200,
    DPI_DEFAULT: 600,
    THUMB_WIDTH: 176,                 // サムネイル生成幅(px)。表示は88px（高DPI画面対策で2倍）
    BYTES_PER_PIXEL_EST: 1.2,         // PNG 概算サイズ係数
    ZIP_MODE: Object.freeze({ FOLDER: 'folder', FLAT: 'flat' }),
    STORAGE_KEY: 'pdf2img.settings.v1',
  });

  // ── ユーティリティ ──────────────────────────────────────────────────
  const pad2 = n => String(n).padStart(2, '0');

  P2I.Util = Object.freeze({
    clamp: (v, min, max) => Math.max(min, Math.min(max, v)),

    wait: ms => new Promise(r => setTimeout(r, ms)),

    uid: (() => { let n = 0; return () => `j${Date.now().toString(36)}${(n++).toString(36)}`; })(),

    escapeHtml: s => String(s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c])),

    /** 拡張子 .pdf を除いたベース名（ZIP 内でのパス区切りを避けるため / \ は置換） */
    baseName: name => (String(name || '').replace(/\.pdf$/i, '').replace(/[\\/]/g, '_') || 'document'),

    isPdf: file => !!file && (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')),

    /** YYYYMMDD_HHMMSS */
    timestamp: (d = new Date()) =>
      `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_` +
      `${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`,

    formatMB: bytes => (bytes / 1024 / 1024).toFixed(1),
  });

  // ── イベントバス（モジュール間の疎結合化） ───────────────────────────
  class EventBus {
    constructor() { this._map = new Map(); }

    on(type, fn) {
      if (!this._map.has(type)) this._map.set(type, new Set());
      this._map.get(type).add(fn);
      return () => this._map.get(type).delete(fn);
    }

    emit(type, payload) {
      (this._map.get(type) || []).forEach(fn => {
        try { fn(payload); } catch (e) { console.error(`[bus:${type}]`, e); }
      });
    }
  }

  // ── 設定ストア（localStorage は利用不可でも動作するようにする） ────────
  class SettingsStore {
    /**
     * @param {string} key       保存キー
     * @param {object} defaults  既定値
     * @param {EventBus} bus     変更通知先（'settings:changed'）
     */
    constructor(key, defaults, bus) {
      this._key = key;
      this._bus = bus;
      this._data = Object.assign({}, defaults, this._load());
    }

    get(name) { return this._data[name]; }

    set(name, value) {
      if (this._data[name] === value) return;
      this._data[name] = value;
      this._save();
      this._bus.emit('settings:changed', { name, value });
    }

    _load() {
      try { return JSON.parse(localStorage.getItem(this._key) || '{}') || {}; }
      catch (_) { return {}; }
    }

    _save() {
      try { localStorage.setItem(this._key, JSON.stringify(this._data)); }
      catch (_) { /* プライベートモード等では保存しない */ }
    }
  }

  P2I.EventBus = EventBus;
  P2I.SettingsStore = SettingsStore;
})(window);
