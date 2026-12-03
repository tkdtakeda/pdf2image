/* p2i-ui.js ── 画面部品（View）
 * 各 View は DOM 描画とユーザー操作の受付のみを担い、処理は受け取ったハンドラへ委譲する（依存性逆転）。
 */
(function (global) {
  'use strict';

  const P2I = global.P2I;
  const { Util, JobStatus } = P2I;
  const esc = Util.escapeHtml;

  /** 反映されたことを視覚的に伝える短いハイライト */
  function flash(el) {
    if (!el) return;
    el.classList.remove('flash');
    void el.offsetWidth;            // アニメーション再始動
    el.classList.add('flash');
  }

  // ── トースト通知 ─────────────────────────────────────────────────────
  const TOAST_ICONS = {
    info: 'fa-circle-info',
    success: 'fa-circle-check',
    warn: 'fa-triangle-exclamation',
    error: 'fa-circle-xmark',
  };

  class Toast {
    constructor(host) { this._host = host; }

    show(message, type = 'info', ms = 3200) {
      const el = document.createElement('div');
      el.className = `toast toast-${type}`;
      el.innerHTML = `<i class="fa-solid ${TOAST_ICONS[type] || TOAST_ICONS.info}"></i><span>${esc(message)}</span>`;
      this._host.appendChild(el);
      setTimeout(() => {
        el.classList.add('out');
        el.addEventListener('animationend', () => el.remove(), { once: true });
      }, ms);
    }
  }

  // ── 折りたたみパネル ─────────────────────────────────────────────────
  const Collapsibles = {
    init(root) {
      root.querySelectorAll('[data-collapse]').forEach(hdr => {
        const body = document.getElementById(hdr.dataset.collapse);
        hdr.addEventListener('click', () => {
          const open = !hdr.classList.contains('open');
          hdr.classList.toggle('open', open);
          hdr.setAttribute('aria-expanded', String(open));
          body.classList.toggle('collapsed', !open);
        });
      });
    },
  };

  // ── ドロップゾーン（ウィンドウ全体でドロップ受付） ───────────────────
  class DropZoneView {
    constructor({ zone, input }, { onFiles }) {
      this._zone = zone;
      this._input = input;
      this._onFiles = onFiles;
      this._dragDepth = 0;
      this._bind();
    }

    setCompact(compact) { this._zone.classList.toggle('compact', compact); }

    _bind() {
      const { _zone: zone, _input: input } = this;
      const hasFiles = e => Array.from((e.dataTransfer && e.dataTransfer.types) || []).includes('Files');

      zone.addEventListener('click', () => input.click());
      zone.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
      });

      input.addEventListener('change', () => {
        if (input.files.length) this._onFiles(Array.from(input.files));
        input.value = '';             // 同じファイルの再選択を可能にする
      });

      // 画面外へのドロップでブラウザが PDF を開いてしまうのを防ぎ、どこに落としても受け付ける
      window.addEventListener('dragenter', e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        this._dragDepth++;
        zone.classList.add('over');
      });
      window.addEventListener('dragover', e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      });
      window.addEventListener('dragleave', e => {
        if (!hasFiles(e)) return;
        this._dragDepth = Math.max(0, this._dragDepth - 1);
        if (!this._dragDepth) zone.classList.remove('over');
      });
      window.addEventListener('drop', e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        this._dragDepth = 0;
        zone.classList.remove('over');
        const files = Array.from(e.dataTransfer.files || []);
        if (files.length) this._onFiles(files);
      });

      // Ctrl+V（ファイルのみ対象。テキスト貼り付けは妨げない）
      document.addEventListener('paste', e => {
        const files = Array.from((e.clipboardData && e.clipboardData.items) || [])
          .filter(it => it.kind === 'file')
          .map(it => it.getAsFile())
          .filter(Boolean);
        if (!files.length) return;
        e.preventDefault();
        this._onFiles(files);
      });
    }
  }

  // ── サマリーバー ─────────────────────────────────────────────────────
  class SummaryView {
    constructor({ bar, text, state, btnReconv, btnClearAll }, { onReconvert, onClearAll }) {
      Object.assign(this, { bar, text, state, btnReconv, btnClearAll });
      btnReconv.addEventListener('click', onReconvert);
      btnClearAll.addEventListener('click', onClearAll);
    }

    render({ jobs, running, needsReconvert }) {
      this.bar.hidden = jobs.length === 0;
      if (!jobs.length) return;

      const pages = jobs.reduce((s, j) => s + (j.numPages || 0), 0);
      const errors = jobs.filter(j => j.status === JobStatus.ERROR).length;
      this.text.textContent = `${jobs.length} ファイル` + (pages ? ` ／ ${pages} ページ` : '');

      if (running) {
        this.state.className = 'sum-state busy';
        this.state.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 変換中';
      } else if (errors) {
        this.state.className = 'sum-state warn';
        this.state.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> 完了（${errors} 件失敗）`;
      } else {
        this.state.className = 'sum-state done';
        this.state.innerHTML = '<i class="fa-solid fa-circle-check"></i> 変換完了';
      }

      this.btnReconv.hidden = !needsReconvert;
      this.btnClearAll.disabled = running;
    }
  }

  // ── 全体プログレス ──────────────────────────────────────────────────
  class ProgressView {
    constructor({ row, fill, label }) { Object.assign(this, { row, fill, label }); }

    render({ jobs, running }) {
      this.row.hidden = !running;
      if (!running || !jobs.length) return;

      const total = jobs.length;
      const finished = jobs.filter(j => j.status === JobStatus.DONE || j.status === JobStatus.ERROR).length;
      const cur = jobs.find(j => j.status === JobStatus.CONVERTING);
      let frac = 0;
      let text = `変換中 ${finished} / ${total} ファイル`;
      if (cur) {
        const done = cur.pages.length + cur.failedPages;
        frac = cur.numPages ? done / cur.numPages : 0;
        text = `変換中 ${finished + 1} / ${total} ファイル ─ ${cur.name}` +
          (cur.numPages ? `（${done} / ${cur.numPages} ページ）` : '（読み込み中）');
      }
      this.fill.style.width = `${Math.round(((finished + frac) / total) * 100)}%`;
      this.label.textContent = text;
    }
  }

  // ── ファイル一覧 ────────────────────────────────────────────────────
  const STATUS_VIEW = {
    [JobStatus.QUEUED]: { icon: 'fa-regular fa-clock', text: '待機中', cls: 'queued' },
    [JobStatus.CONVERTING]: { icon: 'fa-solid fa-spinner fa-spin', text: '変換中', cls: 'busy' },
    [JobStatus.DONE]: { icon: 'fa-solid fa-circle-check', text: '完了', cls: 'done' },
    [JobStatus.ERROR]: { icon: 'fa-solid fa-circle-exclamation', text: '失敗', cls: 'error' },
  };

  class JobListView {
    constructor(el, { onRemove }) {
      this._el = el;
      this._cards = new Map();      // id -> card element
      el.addEventListener('click', e => {
        const btn = e.target.closest('.job-remove');
        if (btn && !btn.disabled) onRemove(btn.closest('.job-card').dataset.id);
      });
    }

    /** 追加・削除を反映（既存カードは再利用） */
    sync(jobs) {
      const ids = new Set(jobs.map(j => j.id));
      this._cards.forEach((card, id) => {
        if (!ids.has(id)) { card.remove(); this._cards.delete(id); }
      });
      jobs.forEach(job => {
        if (!this._cards.has(job.id)) {
          const card = this._createCard(job);
          this._cards.set(job.id, card);
          this._el.appendChild(card);
        }
        this.update(job);
      });
    }

    update(job) {
      const card = this._cards.get(job.id);
      if (!card) return;
      const q = s => card.querySelector(s);
      const sv = STATUS_VIEW[job.status];

      card.className = `job-card st-${sv.cls}`;
      q('.job-meta').textContent = job.numPages ? `${job.numPages} ページ` : '';
      q('.job-state').className = `job-state ${sv.cls}`;
      q('.job-state').innerHTML = `<i class="${sv.icon}"></i> ${sv.text}`;
      q('.job-remove').disabled = job.isBusy;

      const prog = q('.job-prog');
      prog.hidden = job.status !== JobStatus.CONVERTING;
      if (!prog.hidden && job.numPages) {
        q('.job-prog-fill').style.width =
          `${Math.round(((job.pages.length + job.failedPages) / job.numPages) * 100)}%`;
      }

      const err = q('.job-err');
      err.hidden = !job.error;
      err.textContent = job.error;

      this._syncThumbs(q('.prev-strip'), job);
    }

    _syncThumbs(strip, job) {
      if (strip.childElementCount > job.pages.length) strip.innerHTML = '';   // 再変換時
      for (let i = strip.childElementCount; i < job.pages.length; i++) {
        const { pageNum, thumbUrl } = job.pages[i];
        const item = document.createElement('div');
        item.className = 'prev-item';
        item.innerHTML = `<img src="${thumbUrl}" alt="Page ${pageNum}" title="Page ${pageNum}">` +
          `<span class="prev-pg">P.${pageNum}</span>`;
        strip.appendChild(item);
      }
      strip.hidden = job.pages.length === 0;
    }

    _createCard(job) {
      const card = document.createElement('div');
      card.className = 'job-card';
      card.dataset.id = job.id;
      card.innerHTML = `
        <div class="job-hdr">
          <i class="fa-solid fa-file-pdf job-ico"></i>
          <span class="job-name" title="${esc(job.name)}">${esc(job.name)}</span>
          ${job.isSample ? '<span class="tag-sample"><i class="fa-solid fa-flask"></i> サンプル</span>' : ''}
          <span class="job-meta"></span>
          <span class="job-state"></span>
          <button class="icon-btn job-remove" title="一覧から外す" aria-label="一覧から外す">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>
        <div class="job-prog" hidden><div class="job-prog-fill"></div></div>
        <p class="job-err" hidden></p>
        <div class="prev-strip" hidden></div>`;
      return card;
    }
  }

  // ── ダウンロードボタン ───────────────────────────────────────────────
  class DownloadView {
    constructor({ area, btn, icon, label }, { onDownload }) {
      Object.assign(this, { area, btn, icon, label });
      btn.addEventListener('click', onDownload);
    }

    render({ summary, running }) {
      this.area.hidden = running || summary.kind === 'none';
      if (this.area.hidden) return;
      if (summary.singleName) {
        this.label.textContent = summary.kind === 'png'
          ? summary.singleName
          : `${summary.singleName}（${summary.pageCount} 枚）`;
      } else {
        this.label.textContent = `一括ZIP（${summary.fileCount} ファイル ／ ${summary.pageCount} 枚）`;
      }
    }

    setBusy(busy) {
      this.btn.disabled = busy;
      this.icon.className = busy ? 'fa-solid fa-spinner fa-spin' : 'fa-solid fa-download';
    }

    flash() { flash(this.btn); }
  }

  // ── DPI 設定 ────────────────────────────────────────────────────────
  class DpiView {
    constructor({ presets, input }, { onChange }) {
      this._presets = presets;
      this._input = input;
      presets.addEventListener('click', e => {
        const b = e.target.closest('.dpi-btn');
        if (b) onChange(parseInt(b.dataset.dpi, 10));
      });
      input.addEventListener('focus', () => input.select());
      input.addEventListener('change', () => onChange(parseInt(input.value, 10)));
      input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
    }

    setValue(dpi, { animate = false } = {}) {
      this._input.value = dpi;
      let activeBtn = null;
      this._presets.querySelectorAll('.dpi-btn').forEach(b => {
        const on = parseInt(b.dataset.dpi, 10) === dpi;
        b.classList.toggle('active', on);
        if (on) activeBtn = b;
      });
      if (animate) { flash(this._input); flash(activeBtn); }
    }
  }

  // ── ZIP 構成 ────────────────────────────────────────────────────────
  class ZipModeView {
    constructor({ group, hint }, layouts, { onChange }) {
      this._group = group;
      this._hint = hint;
      this._layouts = layouts;
      group.innerHTML = Object.entries(layouts).map(([key, l]) => `
        <button class="seg-btn" role="radio" data-mode="${key}" aria-checked="false">
          <i class="fa-solid ${l.icon}"></i><span>${esc(l.label)}</span>
        </button>`).join('');
      group.addEventListener('click', e => {
        const b = e.target.closest('.seg-btn');
        if (b) onChange(b.dataset.mode);
      });
    }

    setValue(mode, { animate = false } = {}) {
      this._group.querySelectorAll('.seg-btn').forEach(b => {
        const on = b.dataset.mode === mode;
        b.classList.toggle('active', on);
        b.setAttribute('aria-checked', String(on));
      });
      const l = this._layouts[mode];
      this._hint.innerHTML = l ? `<i class="fa-regular fa-file-image"></i> <code>${esc(l.example)}</code>` : '';
      if (animate) flash(this._hint);
    }
  }

  // ── サイズ目安 ──────────────────────────────────────────────────────
  class EstimateView {
    constructor({ card, body }) { Object.assign(this, { card, body }); }

    render({ jobs, dpi, bytesPerPixel }) {
      const measured = jobs.filter(j => j.pageSizePt);
      this.card.hidden = measured.length === 0;
      if (this.card.hidden) return;

      const k = dpi / 72;
      const first = measured[0].pageSizePt;
      const w = Math.round(first.width * k);
      const h = Math.round(first.height * k);
      const totalBytes = measured.reduce((s, j) =>
        s + j.pageSizePt.width * k * j.pageSizePt.height * k * bytesPerPixel * j.numPages, 0);
      const pages = measured.reduce((s, j) => s + j.numPages, 0);

      const row = (label, val) =>
        `<div class="est-row"><span>${label}</span><span class="est-val">${val}</span></div>`;
      this.body.innerHTML =
        row('1枚目サイズ', `${w} × ${h} px`) +
        row('総ページ数', `${pages} ページ`) +
        row('概算合計', `≈ ${Util.formatMB(totalBytes)} MB`);
    }
  }

  // ── サンプルデータ ──────────────────────────────────────────────────
  class SampleView {
    constructor({ btnLoad, btnClear, list }, patterns, { onLoad, onClear }) {
      Object.assign(this, { btnLoad, btnClear });
      list.innerHTML = patterns.map(p =>
        `<li><i class="fa-regular fa-file-pdf"></i> ${esc(p.name.replace(/^sample_|\.pdf$/g, ''))}</li>`).join('');
      btnLoad.addEventListener('click', onLoad);
      btnClear.addEventListener('click', onClear);
    }

    render({ hasSamples }) { this.btnClear.disabled = !hasSamples; }
  }

  // ── ヘルプモーダル ──────────────────────────────────────────────────
  class ModalView {
    constructor({ modal, openBtn, closeBtn }) {
      const close = () => { modal.hidden = true; openBtn.focus(); };
      openBtn.addEventListener('click', () => { modal.hidden = false; closeBtn.focus(); });
      closeBtn.addEventListener('click', close);
      modal.addEventListener('click', e => { if (e.target === modal) close(); });
      document.addEventListener('keydown', e => { if (e.key === 'Escape' && !modal.hidden) close(); });
    }
  }

  P2I.UI = Object.freeze({
    flash, Toast, Collapsibles, DropZoneView, SummaryView, ProgressView, JobListView,
    DownloadView, DpiView, ZipModeView, EstimateView, SampleView, ModalView,
  });
})(window);
