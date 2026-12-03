/* p2i-jobs.js ── 変換ジョブのモデル・ストア・変換キュー
 * JobStore    : ジョブ一覧の保持と変更通知（状態管理のみ）
 * ConversionQueue: 待機中ジョブを1件ずつ順番に変換（処理制御のみ）
 */
(function (global) {
  'use strict';

  const P2I = global.P2I;
  const { Util, PdfRenderer, CONST } = P2I;

  const JobStatus = Object.freeze({
    QUEUED: 'queued',
    CONVERTING: 'converting',
    DONE: 'done',
    ERROR: 'error',
  });

  class Job {
    constructor(file, { isSample = false } = {}) {
      this.id = Util.uid();
      this.file = file;
      this.name = file.name || 'document.pdf';
      this.base = Util.baseName(this.name);
      this.isSample = isSample;
      this.status = JobStatus.QUEUED;
      this.numPages = 0;
      this.pageSizePt = null;   // 1ページ目のサイズ(pt)
      this.dpi = 0;             // 変換に使った DPI
      this.pages = [];          // [{ pageNum, blob, thumbUrl }]
      this.failedPages = 0;
      this.error = '';
    }

    resetForConversion() {
      this.status = JobStatus.QUEUED;
      this.pages = [];
      this.failedPages = 0;
      this.error = '';
    }

    get isBusy() { return this.status === JobStatus.CONVERTING; }
  }

  class JobStore {
    constructor(bus) {
      this._bus = bus;
      this._jobs = [];
    }

    all() { return this._jobs.slice(); }
    has(job) { return this._jobs.includes(job); }
    count() { return this._jobs.length; }
    hasSamples() { return this._jobs.some(j => j.isSample); }
    nextQueued() { return this._jobs.find(j => j.status === JobStatus.QUEUED) || null; }

    add(jobs) {
      if (!jobs.length) return;
      this._jobs.push(...jobs);
      this._changed();
    }

    remove(id) {
      const before = this._jobs.length;
      this._jobs = this._jobs.filter(j => j.id !== id || j.isBusy);
      if (this._jobs.length !== before) this._changed();
    }

    /** 変換中以外のサンプルを削除。削除件数を返す */
    removeSamples() {
      const before = this._jobs.length;
      this._jobs = this._jobs.filter(j => !j.isSample || j.isBusy);
      const removed = before - this._jobs.length;
      if (removed) this._changed();
      return removed;
    }

    clear() {
      if (!this._jobs.length) return;
      this._jobs = [];
      this._changed();
    }

    /** 個別ジョブの状態更新を通知 */
    touch(job) { this._bus.emit('job:updated', job); }

    _changed() { this._bus.emit('jobs:changed', this.all()); }
  }

  class ConversionQueue {
    /**
     * @param {{store: JobStore, renderer: PdfRenderer, getDpi: () => number, bus: EventBus}} deps
     */
    constructor({ store, renderer, getDpi, bus }) {
      this._store = store;
      this._renderer = renderer;
      this._getDpi = getDpi;
      this._bus = bus;
      this._running = false;
      this._autoDownload = false;
    }

    get isRunning() { return this._running; }

    /**
     * 待機中ジョブの処理を開始する。実行中なら現在のループが拾うので何もしない。
     * @param {{autoDownload?: boolean}} opts 完了時に自動保存するか（実行中の追加分は OR で合成）
     */
    run({ autoDownload = false } = {}) {
      this._autoDownload = this._autoDownload || autoDownload;
      if (this._running) return;
      this._loop();
    }

    async _loop() {
      this._running = true;
      this._bus.emit('queue:started');

      let job;
      while ((job = this._store.nextQueued())) {
        await this._process(job);
      }

      const autoDownload = this._autoDownload;
      this._running = false;
      this._autoDownload = false;
      this._bus.emit('queue:drained', { autoDownload });
    }

    async _process(job) {
      job.resetForConversion();
      job.status = JobStatus.CONVERTING;
      job.dpi = this._getDpi();
      this._store.touch(job);

      let doc = null;
      try {
        doc = await this._renderer.open(job.file);
        job.numPages = doc.numPages;
        job.pageSizePt = await this._renderer.measureFirstPage(doc);
        this._store.touch(job);
        this._bus.emit('job:measured', job);

        const scale = job.dpi / 72;
        for (let p = 1; p <= job.numPages; p++) {
          try {
            const r = await this._renderer.renderPage(doc, p, scale, CONST.THUMB_WIDTH);
            job.pages.push({ pageNum: p, blob: r.blob, thumbUrl: r.thumbUrl });
          } catch (e) {
            console.warn(`[${job.name}] page ${p} failed`, e);
            job.failedPages++;
          }
          this._store.touch(job);
        }

        if (job.pages.length) {
          job.status = JobStatus.DONE;
          if (job.failedPages) job.error = `${job.failedPages} ページの変換に失敗しました`;
        } else {
          job.status = JobStatus.ERROR;
          job.error = 'ページを変換できませんでした';
        }
      } catch (err) {
        job.status = JobStatus.ERROR;
        job.error = PdfRenderer.describeError(err);
      } finally {
        if (doc) doc.destroy();
        this._store.touch(job);
      }
    }
  }

  P2I.JobStatus = JobStatus;
  P2I.Job = Job;
  P2I.JobStore = JobStore;
  P2I.ConversionQueue = ConversionQueue;
})(window);
