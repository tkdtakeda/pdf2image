/* p2i-app.js ── アプリケーション組み立て（Composition Root）と操作フロー制御
 * 各モジュールを生成・接続し、ユーザー操作をユースケースに変換する。
 */
(function (global) {
  'use strict';

  const P2I = global.P2I;
  const $ = id => document.getElementById(id);

  const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

  // ── ライブラリ読込確認 ────────────────────────────────────────────────
  if (!global.pdfjsLib || !global.JSZip) {
    document.querySelector('.work-area').insertAdjacentHTML('afterbegin',
      '<div class="fatal"><i class="fa-solid fa-plug-circle-xmark"></i> ' +
      'ライブラリ（PDF.js / JSZip）を読み込めませんでした。ネット接続を確認して再読み込みしてください。</div>');
    return;
  }

  const { CONST, Util, EventBus, SettingsStore, PdfRenderer, OutputPackager, Downloader,
    Job, JobStatus, JobStore, ConversionQueue, SamplePdfFactory, ZIP_LAYOUTS, UI } = P2I;

  class AppController {
    constructor() {
      this.bus = new EventBus();
      this.settings = new SettingsStore(CONST.STORAGE_KEY,
        { dpi: CONST.DPI_DEFAULT, zipMode: CONST.ZIP_MODE.FOLDER }, this.bus);
      this.store = new JobStore(this.bus);
      this.queue = new ConversionQueue({
        store: this.store,
        renderer: new PdfRenderer(global.pdfjsLib, PDFJS_WORKER),
        getDpi: () => this.settings.get('dpi'),
        bus: this.bus,
      });
      this.packager = new OutputPackager(global.JSZip);
      this._downloading = false;

      this._buildViews();
      this._subscribe();
      this._sanitizeSettings();
      this.refresh();
    }

    // ── ユースケース ──────────────────────────────────────────────────
    addFiles(files, { isSample = false } = {}) {
      const pdfs = files.filter(Util.isPdf);
      const skipped = files.length - pdfs.length;
      if (skipped) this.toast.show(`PDF以外の ${skipped} 件は対象外のためスキップしました`, 'warn');
      if (!pdfs.length) return;

      const running = this.queue.isRunning;
      // 変換完了後の新規追加は新しいバッチとして一覧を入れ替える
      if (!running) this.store.clear();

      this.store.add(pdfs.map(f => new Job(f, { isSample })));
      this.toast.show(running
        ? `${pdfs.length} 件を順番待ちに追加しました`
        : `${pdfs.length} 件の変換を開始します`, 'info');
      this.queue.run({ autoDownload: true });
    }

    reconvert() {
      if (this.queue.isRunning) return;
      this.store.all().forEach(j => { j.resetForConversion(); this.store.touch(j); });
      this.queue.run({ autoDownload: false });
    }

    async download({ auto = false } = {}) {
      if (this._downloading || this.queue.isRunning) return;
      this._downloading = true;
      this.views.download.setBusy(true);
      try {
        const out = await this.packager.build(this.store.all(), this.settings.get('zipMode'));
        if (!out) { this.toast.show('保存できる画像がありません', 'warn'); return; }
        Downloader.save(out.blob, out.filename);
        this.toast.show(`${auto ? '変換完了：' : ''}${out.filename} を保存しました`, 'success', 4500);
      } catch (e) {
        console.error(e);
        this.toast.show(`保存に失敗しました：${e.message || e}`, 'error', 6000);
      } finally {
        this._downloading = false;
        this.views.download.setBusy(false);
      }
    }

    removeJob(id) { this.store.remove(id); }

    clearAll() {
      if (this.queue.isRunning) return;
      this.store.clear();
      this.toast.show('一覧をクリアしました', 'info');
    }

    loadSamples() { this.addFiles(SamplePdfFactory.createAll(), { isSample: true }); }

    clearSamples() {
      const n = this.store.removeSamples();
      this.toast.show(n ? `サンプル ${n} 件をクリアしました` : 'クリアできるサンプルはありません', n ? 'success' : 'info');
    }

    setDpi(value) {
      const dpi = Util.clamp(Number.isFinite(value) ? value : CONST.DPI_DEFAULT, CONST.DPI_MIN, CONST.DPI_MAX);
      this.settings.set('dpi', dpi);
      this.views.dpi.setValue(dpi, { animate: true });   // 同値・補正時も入力欄を正規化して反映を示す
    }

    setZipMode(mode) {
      if (!ZIP_LAYOUTS[mode]) return;
      this.settings.set('zipMode', mode);
      this.views.zip.setValue(mode, { animate: true });
      if (this.packager.summarize(this.store.all()).kind === 'zip') this.views.download.flash();
    }

    // ── 画面更新 ──────────────────────────────────────────────────────
    refresh() {
      const jobs = this.store.all();
      const running = this.queue.isRunning;
      const dpi = this.settings.get('dpi');
      const needsReconvert = !running &&
        jobs.some(j => j.status === JobStatus.DONE && j.dpi !== dpi);

      this.views.drop.setCompact(jobs.length > 0);
      this.views.summary.render({ jobs, running, needsReconvert });
      this.views.progress.render({ jobs, running });
      this.views.download.render({ summary: this.packager.summarize(jobs), running });
      this.views.estimate.render({ jobs, dpi, bytesPerPixel: CONST.BYTES_PER_PIXEL_EST });
      this.views.sample.render({ hasSamples: this.store.hasSamples() });
    }

    // ── 組み立て ──────────────────────────────────────────────────────
    _buildViews() {
      this.toast = new UI.Toast($('toastHost'));
      UI.Collapsibles.init(document);

      this.views = {
        drop: new UI.DropZoneView(
          { zone: $('dropZone'), input: $('fileInput') },
          { onFiles: files => this.addFiles(files) }),
        summary: new UI.SummaryView(
          { bar: $('summaryBar'), text: $('sumText'), state: $('sumState'),
            btnReconv: $('btnReconv'), btnClearAll: $('btnClearAll') },
          { onReconvert: () => this.reconvert(), onClearAll: () => this.clearAll() }),
        progress: new UI.ProgressView({ row: $('progRow'), fill: $('progFill'), label: $('progLbl') }),
        jobs: new UI.JobListView($('jobList'), { onRemove: id => this.removeJob(id) }),
        download: new UI.DownloadView(
          { area: $('dlArea'), btn: $('dlBtn'), icon: $('dlIcon'), label: $('dlLabel') },
          { onDownload: () => this.download() }),
        dpi: new UI.DpiView(
          { presets: $('dpiPresets'), input: $('dpiInput') },
          { onChange: v => this.setDpi(v) }),
        zip: new UI.ZipModeView(
          { group: $('zipModeGroup'), hint: $('zipModeHint') }, ZIP_LAYOUTS,
          { onChange: m => this.setZipMode(m) }),
        estimate: new UI.EstimateView({ card: $('estimateCard'), body: $('estimateBody') }),
        sample: new UI.SampleView(
          { btnLoad: $('btnSampleLoad'), btnClear: $('btnSampleClear'), list: $('sampleList') },
          SamplePdfFactory.patterns,
          { onLoad: () => this.loadSamples(), onClear: () => this.clearSamples() }),
        modal: new UI.ModalView({ modal: $('helpModal'), openBtn: $('helpBtn'), closeBtn: $('helpClose') }),
      };
    }

    _subscribe() {
      const { bus } = this;
      bus.on('jobs:changed', jobs => { this.views.jobs.sync(jobs); this.refresh(); });
      bus.on('job:updated', job => { this.views.jobs.update(job); this.refresh(); });
      bus.on('settings:changed', () => this.refresh());
      bus.on('queue:started', () => this.refresh());
      bus.on('queue:drained', ({ autoDownload }) => {
        this.refresh();
        const jobs = this.store.all();
        const failed = jobs.filter(j => j.status === JobStatus.ERROR);
        if (failed.length) {
          this.toast.show(`${failed.length} 件のPDFを変換できませんでした（一覧に理由を表示）`, 'error', 6000);
        }
        if (autoDownload && jobs.some(j => j.pages.length)) this.download({ auto: true });
      });
    }

    /** 保存値が壊れていても既定値で動くよう補正 */
    _sanitizeSettings() {
      const dpi = Util.clamp(parseInt(this.settings.get('dpi'), 10) || CONST.DPI_DEFAULT,
        CONST.DPI_MIN, CONST.DPI_MAX);
      const mode = ZIP_LAYOUTS[this.settings.get('zipMode')] ? this.settings.get('zipMode') : CONST.ZIP_MODE.FOLDER;
      this.settings.set('dpi', dpi);
      this.settings.set('zipMode', mode);
      this.views.dpi.setValue(dpi);
      this.views.zip.setValue(mode);
    }
  }

  P2I.app = new AppController();
})(window);
