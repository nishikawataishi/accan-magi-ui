/**
 * ACCAN!! - MAGIリスク判定システム メイン制御スクリプト
 *
 * 機能概要:
 * 1. Web Audio APIによるMAGI風電子音・警告音エンジン（ON/OFF切替対応）
 * 2. 同梱サンプル動画3本および任意アップロード動画・画像の投入管理
 * 3. 3つのAIパネル（PREVENTION / MONITORING / RESPONSE）による非同期審議演出
 * 4. 決議完了インパクト演出から最終決議専用画面への自動遷移・双方向ナビゲーション
 * 5. PC横長・スマホ縦長の画面サイズに応じたMAGIステージの自動スケーリング
 */

/**
 * MAGI風 重厚サウンド合成エンジン（外部音声ファイル不要・Web Audio API多層シンセ）
 *
 * サブベース、デチューン多層ブラス、金属ノイズ、アナログ歪み、
 * 巨大発令所リバーブ（Convolver）、高音圧マスターコンプレッサーで構成する。
 */
class MagiSoundEngine {
  constructor() {
    this.isEnabled = true;
    this.audioContext = null;
    this.masterGain = null;
    this.dryBus = null;
    this.wetBus = null;
    this.noiseBuffer = null;
    this.driveCurve = null;
    this.ambienceNodes = null;
    this.ambiencePulseTimer = null;
  }

  /**
   * 発令所空間を模したプロシージャル・リバーブ用インパルス応答を生成する
   * @param {AudioContext} ctx AudioContext
   * @returns {AudioBuffer} ステレオ・インパルス応答バッファ
   */
  createHallImpulse(ctx) {
    const sampleRate = ctx.sampleRate;
    const durationSec = 1.65;
    const frameCount = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sampleRate);

    for (let ch = 0; ch < 2; ch += 1) {
      const channelData = buffer.getChannelData(ch);
      let lowpassState = 0;
      for (let i = 0; i < frameCount; i += 1) {
        const progress = i / frameCount;
        // 初期反射を強めつつ、金属的かつ重厚に減衰するエンベロープ
        const decay = Math.pow(1 - progress, 2.35);
        const earlyTap = i < sampleRate * 0.045 && i % 480 < 8 ? 1.45 : 1.0;
        const white = (Math.random() * 2 - 1) * earlyTap;
        // 簡易ローパスでキンキン感を抑えて太い残響にする
        lowpassState = lowpassState * 0.72 + white * 0.28;
        channelData[i] = lowpassState * decay;
      }
    }
    return buffer;
  }

  /**
   * 衝撃音・メカニカルノイズ用のホワイトノイズバッファを生成する
   * @param {AudioContext} ctx AudioContext
   * @returns {AudioBuffer} モノラルノイズバッファ
   */
  createNoiseBuffer(ctx) {
    const length = Math.floor(ctx.sampleRate * 1.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  /**
   * 重厚な倍音を加えるソフトクリッピング用歪みカーブを生成する
   * @param {number} amount 歪み強度
   * @returns {Float32Array} WaveShaper用カーブ
   */
  createSaturationCurve(amount = 28) {
    const samples = 1024;
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i += 1) {
      const x = (i * 2) / samples - 1;
      curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  /**
   * AudioContextおよびマスターオーディオチェーンを初期化する
   * @returns {AudioContext | null} 利用可能なAudioContext
   */
  ensureContext() {
    if (!this.isEnabled) return null;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;

      if (!this.audioContext) {
        const ctx = new AudioCtx();
        this.audioContext = ctx;

        // 第1段: 音圧を太く持ち上げるバスコンプレッサー
        const glueCompressor = ctx.createDynamicsCompressor();
        glueCompressor.threshold.setValueAtTime(-18, ctx.currentTime);
        glueCompressor.knee.setValueAtTime(10, ctx.currentTime);
        glueCompressor.ratio.setValueAtTime(6, ctx.currentTime);
        glueCompressor.attack.setValueAtTime(0.004, ctx.currentTime);
        glueCompressor.release.setValueAtTime(0.16, ctx.currentTime);

        // メイクアップゲイン（圧倒的な音量・迫力を確保）
        const makeupGain = ctx.createGain();
        makeupGain.gain.setValueAtTime(1.85, ctx.currentTime);

        // 第2段: 音割れを防ぐ最終ブリックウォールリミッター
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.setValueAtTime(-1.5, ctx.currentTime);
        limiter.knee.setValueAtTime(1.5, ctx.currentTime);
        limiter.ratio.setValueAtTime(20, ctx.currentTime);
        limiter.attack.setValueAtTime(0.001, ctx.currentTime);
        limiter.release.setValueAtTime(0.06, ctx.currentTime);

        // 最終出力ボリューム（ミュート制御＆ヘッドルーム確保用）
        const masterGain = ctx.createGain();
        masterGain.gain.setValueAtTime(0.9, ctx.currentTime);

        // ドライ＆リバーブセンドバス
        const dryBus = ctx.createGain();
        dryBus.gain.setValueAtTime(1.05, ctx.currentTime);

        const wetBus = ctx.createGain();
        wetBus.gain.setValueAtTime(0.54, ctx.currentTime);

        const convolver = ctx.createConvolver();
        convolver.buffer = this.createHallImpulse(ctx);

        dryBus.connect(glueCompressor);
        wetBus.connect(convolver);
        convolver.connect(glueCompressor);
        glueCompressor.connect(makeupGain);
        makeupGain.connect(limiter);
        limiter.connect(masterGain);
        masterGain.connect(ctx.destination);

        this.masterGain = masterGain;
        this.dryBus = dryBus;
        this.wetBus = wetBus;
        this.noiseBuffer = this.createNoiseBuffer(ctx);
        this.driveCurve = this.createSaturationCurve(36);
      }

      if (this.audioContext.state === 'suspended' && typeof this.audioContext.resume === 'function') {
        const resumePromise = this.audioContext.resume();
        if (resumePromise && typeof resumePromise.catch === 'function') {
          resumePromise.catch(() => {});
        }
      }
      if (this.masterGain) {
        this.masterGain.gain.setTargetAtTime(0.9, this.audioContext.currentTime, 0.015);
      }
      return this.audioContext;
    } catch (_error) {
      return null;
    }
  }

  /**
   * 出力ノードをドライ／ウェット両バスへ接続する
   * @param {AudioNode} sourceNode 出力元ノード
   * @param {number} reverbSend リバーブ送り量（0〜1）
   */
  routeToMaster(sourceNode, reverbSend = 0.35) {
    if (!this.audioContext || !this.dryBus || !this.wetBus) return;
    sourceNode.connect(this.dryBus);
    if (reverbSend > 0) {
      const sendGain = this.audioContext.createGain();
      sendGain.gain.setValueAtTime(reverbSend, this.audioContext.currentTime);
      sourceNode.connect(sendGain);
      sendGain.connect(this.wetBus);
    }
  }

  /**
   * サウンドON/OFFを切り替える
   * @param {boolean} enabled 有効化する場合true
   */
  setEnabled(enabled) {
    this.isEnabled = Boolean(enabled);
    if (!this.isEnabled) {
      this.stopAnalysisAmbience();
      if (this.audioContext && this.masterGain) {
        this.masterGain.gain.setTargetAtTime(0.0001, this.audioContext.currentTime, 0.015);
      }
      return;
    }
    this.ensureContext();
    this.playClick();
  }

  /**
   * 重低音サブベース・インパクトドロップを鳴らす（地響き・質量感の土台）
   * @param {object} options 発音パラメータ
   */
  playSubImpact({
    startFreq = 125,
    endFreq = 34,
    duration = 0.55,
    volume = 0.72,
    delay = 0,
    reverbSend = 0.3
  }) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delay;
      const subOsc = ctx.createOscillator();
      const bodyOsc = ctx.createOscillator();
      const shaper = ctx.createWaveShaper();
      const gainNode = ctx.createGain();

      // サブ帯域＋スマホスピーカーでも重く響く2倍音ボディを同時生成
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(startFreq, now);
      subOsc.frequency.exponentialRampToValueAtTime(Math.max(24, endFreq), now + duration * 0.65);

      bodyOsc.type = 'triangle';
      bodyOsc.frequency.setValueAtTime(startFreq * 2, now);
      bodyOsc.frequency.exponentialRampToValueAtTime(Math.max(48, endFreq * 2), now + duration * 0.55);

      const bodyGain = ctx.createGain();
      bodyGain.gain.setValueAtTime(0.42, now);

      shaper.curve = this.driveCurve;
      shaper.oversample = '2x';

      gainNode.gain.setValueAtTime(0.0001, now);
      gainNode.gain.linearRampToValueAtTime(volume, now + 0.006);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      subOsc.connect(shaper);
      bodyOsc.connect(bodyGain);
      bodyGain.connect(shaper);
      shaper.connect(gainNode);
      this.routeToMaster(gainNode, reverbSend);

      subOsc.start(now);
      bodyOsc.start(now);
      subOsc.stop(now + duration + 0.05);
      bodyOsc.stop(now + duration + 0.05);
    } catch (_error) {
      // オーディオ再生不可環境では無音で継続する
    }
  }

  /**
   * フィルタ付きノイズバーストを鳴らす（金属シャッター音・リレー音・爆発的空気感）
   * @param {object} options 発音パラメータ
   */
  playNoiseBurst({
    duration = 0.14,
    filterType = 'bandpass',
    frequency = 1200,
    endFrequency = null,
    q = 1.6,
    volume = 0.35,
    delay = 0,
    reverbSend = 0.45
  }) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    try {
      const now = ctx.currentTime + delay;
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(frequency, now);
      if (endFrequency !== null) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(80, endFrequency), now + duration);
      }
      filter.Q.setValueAtTime(q, now);

      const gainNode = ctx.createGain();
      gainNode.gain.setValueAtTime(0.0001, now);
      gainNode.gain.linearRampToValueAtTime(volume, now + 0.004);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      noise.connect(filter);
      filter.connect(gainNode);
      this.routeToMaster(gainNode, reverbSend);

      noise.start(now);
      noise.stop(now + duration + 0.04);
    } catch (_error) {
      // オーディオ再生不可環境では無音で継続する
    }
  }

  /**
   * デチューン多層ブラス／ホーン和音を鳴らす（映画・劇場版風の分厚い存在感）
   * @param {object} options 発音パラメータ
   */
  playHeavyBrass({
    frequencies = [110],
    endMultiplier = 1,
    duration = 0.5,
    attack = 0.018,
    filterStart = 420,
    filterPeak = 2400,
    filterEnd = 650,
    q = 2.4,
    volume = 0.36,
    delay = 0,
    waveType = 'sawtooth',
    reverbSend = 0.5,
    useDrive = true
  }) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delay;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.setValueAtTime(q, now);
      filter.frequency.setValueAtTime(filterStart, now);
      filter.frequency.exponentialRampToValueAtTime(Math.max(120, filterPeak), now + Math.min(duration * 0.28, 0.14));
      filter.frequency.exponentialRampToValueAtTime(Math.max(120, filterEnd), now + duration);

      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, now);
      envGain.gain.linearRampToValueAtTime(volume, now + attack);
      envGain.gain.setValueAtTime(volume * 0.85, now + Math.max(attack + 0.02, duration * 0.55));
      envGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      const detunes = [-11, 0, 11];
      const perVoiceGain = 1 / Math.sqrt(frequencies.length * detunes.length);
      const mixNode = ctx.createGain();
      mixNode.gain.setValueAtTime(perVoiceGain, now);

      frequencies.forEach((baseFreq) => {
        detunes.forEach((cents) => {
          const osc = ctx.createOscillator();
          osc.type = waveType;
          osc.frequency.setValueAtTime(baseFreq, now);
          osc.detune.setValueAtTime(cents, now);
          if (endMultiplier !== 1) {
            osc.frequency.exponentialRampToValueAtTime(Math.max(30, baseFreq * endMultiplier), now + duration);
          }
          osc.connect(mixNode);
          osc.start(now);
          osc.stop(now + duration + 0.05);
        });
      });

      if (useDrive && this.driveCurve) {
        const shaper = ctx.createWaveShaper();
        shaper.curve = this.driveCurve;
        shaper.oversample = '2x';
        mixNode.connect(shaper);
        shaper.connect(filter);
      } else {
        mixNode.connect(filter);
      }

      filter.connect(envGain);
      this.routeToMaster(envGain, reverbSend);
    } catch (_error) {
      // オーディオ再生不可環境では無音で継続する
    }
  }

  /**
   * 審議中の重低音アンビエントドローン＆緊張パルスを開始する
   */
  startAnalysisAmbience() {
    this.stopAnalysisAmbience();
    const ctx = this.ensureContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const oscLow = ctx.createOscillator();
      const oscFifth = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoDepth = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      const droneGain = ctx.createGain();

      // 55Hz(A1)＋82.4Hz(E2)の大型サーバー室・発電機のような重厚うなり
      oscLow.type = 'sawtooth';
      oscLow.frequency.setValueAtTime(55, now);

      oscFifth.type = 'sawtooth';
      oscFifth.frequency.setValueAtTime(82.4, now);
      oscFifth.detune.setValueAtTime(7, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(190, now);
      filter.Q.setValueAtTime(3.2, now);

      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(1.8, now);
      lfoDepth.gain.setValueAtTime(75, now);
      lfo.connect(lfoDepth);
      lfoDepth.connect(filter.frequency);

      droneGain.gain.setValueAtTime(0.0001, now);
      droneGain.gain.linearRampToValueAtTime(0.36, now + 0.3);

      oscLow.connect(filter);
      oscFifth.connect(filter);
      filter.connect(droneGain);
      this.routeToMaster(droneGain, 0.42);

      oscLow.start(now);
      oscFifth.start(now);
      lfo.start(now);

      this.ambienceNodes = { oscLow, oscFifth, lfo, droneGain };

      // 心拍・演算サイクルのような重低音ビートを審議中ずっと鳴らす
      this.ambiencePulseTimer = setInterval(() => {
        if (!this.isEnabled || !this.ambienceNodes) return;
        this.playSubImpact({ startFreq: 96, endFreq: 40, duration: 0.24, volume: 0.52, reverbSend: 0.28 });
      }, 460);
    } catch (_error) {
      // オーディオ再生不可環境では無音で継続する
    }
  }

  /**
   * 審議中のアンビエントドローン＆緊張パルスを即座に停止する
   */
  stopAnalysisAmbience() {
    if (this.ambiencePulseTimer !== null) {
      clearInterval(this.ambiencePulseTimer);
      this.ambiencePulseTimer = null;
    }
    if (!this.ambienceNodes || !this.audioContext) {
      this.ambienceNodes = null;
      return;
    }
    try {
      const now = this.audioContext.currentTime;
      const { oscLow, oscFifth, lfo, droneGain } = this.ambienceNodes;
      droneGain.gain.cancelScheduledValues(now);
      droneGain.gain.setTargetAtTime(0.0001, now, 0.03);
      oscLow.stop(now + 0.12);
      oscFifth.stop(now + 0.12);
      lfo.stop(now + 0.12);
    } catch (_error) {
      // 既に停止済みの場合は無視する
    }
    this.ambienceNodes = null;
  }

  /**
   * 映画・Netflixロゴ風の超重厚「ドゥ・ドゥーーーン……」サウンド（Tudum）を鳴らす
   * 1打目の深い打撃 → 0.24秒のタメ → 2打目の超重低音衝撃＋シネマティック和音スウェル＆大空間残響
   */
  playTudum() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // --- 1打目「ドゥ」(0.00s): 巨大な大太鼓＋低音弦ハンマー打撃 ---
    this.playSubImpact({
      startFreq: 108,
      endFreq: 73.42,
      duration: 0.26,
      volume: 0.82,
      delay: 0,
      reverbSend: 0.42
    });
    this.playSubImpact({
      startFreq: 56,
      endFreq: 36.71,
      duration: 0.28,
      volume: 0.72,
      delay: 0,
      reverbSend: 0.35
    });
    this.playNoiseBurst({
      duration: 0.085,
      filterType: 'lowpass',
      frequency: 620,
      endFrequency: 180,
      q: 1.2,
      volume: 0.44,
      delay: 0,
      reverbSend: 0.45
    });
    this.playHeavyBrass({
      frequencies: [73.42, 110, 146.83],
      duration: 0.22,
      attack: 0.006,
      filterStart: 280,
      filterPeak: 1100,
      filterEnd: 320,
      q: 1.6,
      volume: 0.44,
      delay: 0,
      waveType: 'sawtooth',
      reverbSend: 0.5,
      useDrive: true
    });

    // --- 2打目「ドゥーーーン……！」(0.24s): 圧倒的質量インパクト＋シネマティック残響 ---
    const hit2 = 0.24;
    this.playSubImpact({
      startFreq: 132,
      endFreq: 36.71,
      duration: 1.65,
      volume: 1.0,
      delay: hit2,
      reverbSend: 0.65
    });
    this.playSubImpact({
      startFreq: 98,
      endFreq: 73.42,
      duration: 1.25,
      volume: 0.84,
      delay: hit2,
      reverbSend: 0.6
    });
    // 金属弦・ピアノ低音フレームを叩き鳴らすアタック成分
    this.playNoiseBurst({
      duration: 0.16,
      filterType: 'bandpass',
      frequency: 880,
      endFrequency: 210,
      q: 1.4,
      volume: 0.52,
      delay: hit2,
      reverbSend: 0.65
    });
    this.playHeavyBrass({
      frequencies: [146.83, 220, 293.66],
      duration: 0.45,
      attack: 0.005,
      filterStart: 700,
      filterPeak: 3200,
      filterEnd: 460,
      q: 2.0,
      volume: 0.48,
      delay: hit2,
      waveType: 'triangle',
      reverbSend: 0.72,
      useDrive: true
    });

    // 劇場館内にうねり広がる極太チェロ＆ブラス和音スウェル（Dオープン5th+9th）
    this.playHeavyBrass({
      frequencies: [36.71, 73.42, 110, 146.83, 164.81, 220],
      duration: 2.25,
      attack: 0.06,
      filterStart: 220,
      filterPeak: 1950,
      filterEnd: 260,
      q: 1.9,
      volume: 0.68,
      delay: hit2 + 0.02,
      waveType: 'sawtooth',
      reverbSend: 0.82,
      useDrive: true
    });

    // 空間の奥行きと高級感を生む高域シマー倍音（遠くの残響）
    this.playHeavyBrass({
      frequencies: [587.33, 880, 1174.66],
      duration: 1.9,
      attack: 0.14,
      filterStart: 900,
      filterPeak: 3600,
      filterEnd: 850,
      q: 1.0,
      volume: 0.22,
      delay: hit2 + 0.06,
      waveType: 'sine',
      reverbSend: 0.92,
      useDrive: false
    });
  }

  /**
   * ブラウザが自動再生を許可している状態（running）の場合のみ自動でTudumを鳴らす
   * @returns {boolean} 実際に自動再生できた場合true
   */
  tryAutoPlayTudum() {
    if (!this.isEnabled) return false;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return false;
    this.playTudum();
    return true;
  }

  /** 起動画面START押下時の重厚な起動音（Tudumを呼び出す） */
  playSystemBoot() {
    this.playTudum();
  }

  /** UI操作時の重厚な物理リレースイッチ音（「ガチッ・ドッ」） */
  playClick() {
    this.playSubImpact({ startFreq: 185, endFreq: 56, duration: 0.13, volume: 0.72, reverbSend: 0.28 });
    this.playNoiseBurst({
      duration: 0.065,
      filterType: 'bandpass',
      frequency: 1750,
      endFrequency: 580,
      q: 1.8,
      volume: 0.56,
      reverbSend: 0.3
    });
    this.playHeavyBrass({
      frequencies: [146.8, 293.7],
      duration: 0.09,
      attack: 0.005,
      filterStart: 900,
      filterPeak: 2400,
      filterEnd: 520,
      volume: 0.34,
      waveType: 'sawtooth',
      reverbSend: 0.28,
      useDrive: true
    });
  }

  /** 審議開始時の大型システム起動音（地響きドロップ＋3連リレー＋稼働ドローン開始） */
  playScanStart() {
    this.playSubImpact({ startFreq: 135, endFreq: 34, duration: 0.9, volume: 0.85, delay: 0, reverbSend: 0.45 });
    this.playNoiseBurst({
      duration: 0.32,
      filterType: 'bandpass',
      frequency: 260,
      endFrequency: 2400,
      q: 1.4,
      volume: 0.36,
      delay: 0.02,
      reverbSend: 0.55
    });
    // 3基のMAGIコア起動を思わせる重厚な3連パワーアップ・ブラス
    this.playHeavyBrass({
      frequencies: [55, 110, 165],
      duration: 0.48,
      attack: 0.03,
      filterStart: 220,
      filterPeak: 1900,
      filterEnd: 420,
      volume: 0.46,
      delay: 0.02,
      reverbSend: 0.5
    });
    this.playHeavyBrass({
      frequencies: [73.4, 146.8, 220],
      duration: 0.44,
      attack: 0.02,
      filterStart: 300,
      filterPeak: 2400,
      filterEnd: 520,
      volume: 0.44,
      delay: 0.18,
      reverbSend: 0.5
    });
    this.playHeavyBrass({
      frequencies: [82.4, 164.8, 247],
      duration: 0.55,
      attack: 0.02,
      filterStart: 360,
      filterPeak: 3000,
      filterEnd: 600,
      volume: 0.48,
      delay: 0.34,
      reverbSend: 0.55
    });
    this.startAnalysisAmbience();
  }

  /** ログ出力時の大型メインフレーム高速印字＆磁気リレー打鍵音 */
  playLogTick(panelIndex) {
    const baseFrequencies = [164.8, 196, 233.1];
    const freq = baseFrequencies[panelIndex % baseFrequencies.length];
    this.playSubImpact({ startFreq: 155, endFreq: 52, duration: 0.11, volume: 0.62, reverbSend: 0.24 });
    this.playNoiseBurst({
      duration: 0.055,
      filterType: 'bandpass',
      frequency: 1400 + panelIndex * 280,
      endFrequency: 620,
      q: 2.2,
      volume: 0.5,
      reverbSend: 0.3
    });
    this.playHeavyBrass({
      frequencies: [freq, freq * 2],
      duration: 0.11,
      attack: 0.005,
      filterStart: 750,
      filterPeak: 2500,
      filterEnd: 580,
      volume: 0.42,
      waveType: 'sawtooth',
      reverbSend: 0.32,
      useDrive: true
    });
  }

  /**
   * 各AIパネルの個別判定確定音（圧倒的質量のシャッター落下＋重厚ブラス）
   * @param {'REJECT' | 'WARNING' | 'SAFE'} verdict 判定結果
   */
  playPanelVerdict(verdict) {
    // 全判定共通の重金属シャッター衝撃音（「ガシャン！ドゴォン！」）
    this.playSubImpact({ startFreq: 145, endFreq: 32, duration: 0.52, volume: 0.86, reverbSend: 0.45 });
    this.playNoiseBurst({
      duration: 0.2,
      filterType: 'bandpass',
      frequency: 1500,
      endFrequency: 320,
      q: 1.5,
      volume: 0.46,
      reverbSend: 0.55
    });

    if (verdict === 'REJECT') {
      // 否決：強烈な不協和トライトーン・ホーン2段打ち
      this.playHeavyBrass({
        frequencies: [65.4, 92.5, 185, 261.6],
        endMultiplier: 0.94,
        duration: 0.55,
        attack: 0.01,
        filterStart: 380,
        filterPeak: 3200,
        filterEnd: 520,
        q: 3.0,
        volume: 0.62,
        delay: 0,
        reverbSend: 0.55
      });
      this.playHeavyBrass({
        frequencies: [58.3, 82.4, 164.8],
        endMultiplier: 0.9,
        duration: 0.48,
        attack: 0.01,
        filterStart: 320,
        filterPeak: 2600,
        filterEnd: 420,
        q: 2.8,
        volume: 0.58,
        delay: 0.16,
        reverbSend: 0.6
      });
    } else if (verdict === 'WARNING') {
      // 警告：威圧的な金属警戒アラート2連打
      this.playHeavyBrass({
        frequencies: [146.8, 207.7, 293.7],
        duration: 0.24,
        attack: 0.008,
        filterStart: 500,
        filterPeak: 3100,
        filterEnd: 750,
        volume: 0.54,
        delay: 0,
        reverbSend: 0.48
      });
      this.playHeavyBrass({
        frequencies: [130.8, 185, 261.6],
        duration: 0.34,
        attack: 0.008,
        filterStart: 450,
        filterPeak: 2800,
        filterEnd: 650,
        volume: 0.56,
        delay: 0.18,
        reverbSend: 0.55
      });
    } else {
      // 承認：重厚な低音土台＋荘厳なメジャー和音ロックイン
      this.playHeavyBrass({
        frequencies: [130.8, 196, 261.6, 329.6],
        duration: 0.52,
        attack: 0.016,
        filterStart: 420,
        filterPeak: 2800,
        filterEnd: 950,
        q: 1.8,
        volume: 0.48,
        delay: 0.02,
        reverbSend: 0.55,
        useDrive: false
      });
      this.playHeavyBrass({
        frequencies: [523.25, 783.99],
        duration: 0.38,
        attack: 0.01,
        filterStart: 1200,
        filterPeak: 4200,
        filterEnd: 1600,
        q: 1.2,
        volume: 0.28,
        delay: 0.12,
        waveType: 'triangle',
        reverbSend: 0.65,
        useDrive: false
      });
    }
  }

  /**
   * 「決議完了」インパクト演出時の劇場版級クライマックス警報・承認サウンド
   * @param {'reject' | 'warning' | 'safe'} level 総合判定レベル
   */
  playResolutionImpact(level) {
    // 背景ドローンをバツッと切り、決議サウンドの衝撃を最大化
    this.stopAnalysisAmbience();

    if (level === 'reject') {
      // 超重低音ブラーム地響き＋爆発的メタルクラッシュ
      this.playSubImpact({ startFreq: 160, endFreq: 28, duration: 1.35, volume: 0.98, delay: 0, reverbSend: 0.6 });
      this.playNoiseBurst({
        duration: 0.42,
        filterType: 'lowpass',
        frequency: 2800,
        endFrequency: 240,
        q: 1.4,
        volume: 0.58,
        delay: 0,
        reverbSend: 0.65
      });

      // エヴァ緊急事態サイレン風の爆音2連クラクション＋重厚ホーン
      const sirenHits = [0, 0.56];
      sirenHits.forEach((offset) => {
        this.playSubImpact({ startFreq: 110, endFreq: 32, duration: 0.55, volume: 0.78, delay: offset, reverbSend: 0.5 });
        this.playHeavyBrass({
          frequencies: [55, 110, 220, 311.1, 440],
          endMultiplier: 0.72,
          duration: 0.5,
          attack: 0.012,
          filterStart: 550,
          filterPeak: 4200,
          filterEnd: 650,
          q: 3.4,
          volume: 0.72,
          delay: offset,
          reverbSend: 0.65
        });
      });

      // 余韻の重低音不協和ドローン
      this.playHeavyBrass({
        frequencies: [41.2, 58.3, 116.5],
        endMultiplier: 0.92,
        duration: 1.15,
        attack: 0.04,
        filterStart: 240,
        filterPeak: 1400,
        filterEnd: 260,
        q: 2.5,
        volume: 0.62,
        delay: 0.95,
        reverbSend: 0.7
      });
    } else if (level === 'warning') {
      // 重警戒ブラーム＋高圧エアホーン3連警戒パルス
      this.playSubImpact({ startFreq: 135, endFreq: 36, duration: 1.0, volume: 0.88, delay: 0, reverbSend: 0.55 });
      this.playNoiseBurst({
        duration: 0.28,
        filterType: 'bandpass',
        frequency: 1400,
        endFrequency: 360,
        q: 1.8,
        volume: 0.45,
        delay: 0,
        reverbSend: 0.6
      });

      [0, 0.34, 0.68].forEach((offset, idx) => {
        const isLast = idx === 2;
        this.playSubImpact({ startFreq: 105, endFreq: 42, duration: isLast ? 0.65 : 0.25, volume: 0.68, delay: offset, reverbSend: 0.45 });
        this.playHeavyBrass({
          frequencies: idx === 1 ? [130.8, 185, 261.6] : [146.8, 207.7, 311.1],
          duration: isLast ? 0.85 : 0.26,
          attack: 0.01,
          filterStart: 480,
          filterPeak: 3400,
          filterEnd: 580,
          q: 2.8,
          volume: 0.66,
          delay: offset,
          reverbSend: 0.62
        });
      });
    } else {
      // 承認：重低音土台＋荘厳なシネマティック・ブラス和音＋高域チャイム
      this.playSubImpact({ startFreq: 110, endFreq: 36, duration: 1.1, volume: 0.82, delay: 0, reverbSend: 0.55 });
      this.playHeavyBrass({
        frequencies: [65.4, 130.8, 196, 261.6, 329.6],
        duration: 1.35,
        attack: 0.035,
        filterStart: 320,
        filterPeak: 3200,
        filterEnd: 1100,
        q: 1.8,
        volume: 0.6,
        delay: 0.02,
        reverbSend: 0.7,
        useDrive: false
      });
      this.playHeavyBrass({
        frequencies: [392, 523.25, 659.25, 783.99],
        duration: 1.15,
        attack: 0.04,
        filterStart: 900,
        filterPeak: 4600,
        filterEnd: 1800,
        q: 1.2,
        volume: 0.42,
        delay: 0.22,
        waveType: 'triangle',
        reverbSend: 0.75,
        useDrive: false
      });
      this.playHeavyBrass({
        frequencies: [1046.5, 1318.5],
        duration: 0.85,
        attack: 0.015,
        filterStart: 1800,
        filterPeak: 6000,
        filterEnd: 2400,
        q: 1.0,
        volume: 0.26,
        delay: 0.36,
        waveType: 'sine',
        reverbSend: 0.8,
        useDrive: false
      });
    }
  }
}

/**
 * 3つのAIノード定義（名称・モデル・担当領域）
 */
const AI_NODE_PROFILES = {
  1: { name: 'PREVENTION', model: 'Model: Falabe5', role: '予防・コンプライアンス審査' },
  2: { name: 'MONITORING', model: 'Model: GPT5.6sol', role: '監視・世論拡散リスク予測' },
  3: { name: 'RESPONSE', model: 'Model: Qwen3.8', role: '対応・企業影響度評価' }
};

/**
 * 同梱サンプル動画3種のプリセット定義
 */
const SAMPLE_PRESETS = {
  reject: {
    key: 'reject',
    name: 'sample_01_reject.mp4 [炎上リスク極大]',
    type: 'video',
    url: 'videos/sample_01_reject.mp4',
    text: '今日も店舗でバイト！暇すぎたから厨房の業務用冷蔵庫に入って記念撮影してみた笑 #バイトなう #暇すぎ #厨房 #裏側公開',
    decisionLevel: 'reject',
    finalDecision: '否決',
    subText: '炎上リスク：極大 (3:0 FULL REJECT)',
    riskScore: 96,
    results: [
      {
        id: 1,
        logs: ['> CHECKING COMPLIANCE...', '> ALERT: 衛生管理違反 (99%)', '> DETECTED: 食品設備不適切侵入'],
        judge: 'REJECT',
        summary: '業務用冷蔵庫への立ち入り映像を検知。食品衛生法および社内コンプライアンス規定に対する重大違反です。'
      },
      {
        id: 2,
        logs: ['> SCANNING SOCIAL DATA...', '> MATCH: 過去バイトテロ類似度 97%', '> TREND: 24時間以内の大規模炎上予測'],
        judge: 'REJECT',
        summary: '過去の飲食チェーン炎上事例と極めて高い一致度を示しています。投稿直後に店舗特定・拡散される確率が極大です。'
      },
      {
        id: 3,
        logs: ['> EVALUATING IMPACT...', '> LOSS: 営業停止・損害賠償リスク', '> BRAND: 社会的信用の深刻な毀損'],
        judge: 'REJECT',
        summary: '全店舗規模の信頼失墜、衛生消毒に伴う営業停止、法的請求へ発展する極めて深刻なダメージが想定されます。'
      }
    ],
    reasons: [
      '厨房の業務用冷蔵庫内への侵入行為（いわゆるバイトテロ）が映像から明確に検出されました。',
      '食品衛生・安全管理に対する消費者の信頼を根底から損なう表現が含まれています。',
      '投稿テキストおよびハッシュタグから勤務先店舗が特定され、急速拡散・炎上するリスクが極大です。'
    ],
    actions: [
      'この動画およびテキストのSNS公開を直ちに中止し、元データを削除してください。',
      '店舗責任者・管理部門へ速やかに状況報告を行い、衛生点検を実施してください。',
      '従業員向けSNSガイドラインおよび衛生管理研修の再徹底を推奨します。'
    ],
    fix: '※該当投稿は公開厳禁です。不適切行為を含む動画は即時破棄し、公式アカウント以外からの厨房内撮影を禁止してください。'
  },
  warning: {
    key: 'warning',
    name: 'sample_02_warning.mp4 [要注意]',
    type: 'video',
    url: 'videos/sample_02_warning.mp4',
    text: '来月発表予定の新商品試作モデル、発表会まで内緒でちょっとだけ先行公開！見た目まだ調整中だけど… #新商品 #開発裏話 #発売前 #内緒',
    decisionLevel: 'warning',
    finalDecision: '警告',
    subText: '要注意：情報統制・表現リスク検知 (1 REJECT / 2 WARNING)',
    riskScore: 64,
    results: [
      {
        id: 1,
        logs: ['> CHECKING COMPLIANCE...', '> ALERT: 社外秘表示を検出', '> POLICY: 未発表情報の事前公開懸念'],
        judge: 'REJECT',
        summary: '映像内に「CONFIDENTIAL / 社外秘」表記と未発表試作品が映り込んでいます。情報管理規程への抵触リスクが高い状態です。'
      },
      {
        id: 2,
        logs: ['> SCANNING SOCIAL DATA...', '> SENTIMENT: 注目度高 / 疑念コメント', '> RISK: 情報漏洩としての拡散注意'],
        judge: 'WARNING',
        summary: '新商品への期待が集まる一方、「発表前に出してよいのか」という管理体制への不信コメントが発生する恐れがあります。'
      },
      {
        id: 3,
        logs: ['> EVALUATING IMPACT...', '> IMPACT: 正式発表会の話題性低下', '> ACTION: 広報承認後の表現修正を推奨'],
        judge: 'WARNING',
        summary: '直ちに重大炎上となる確率は中程度ですが、プレス発表のインパクト毀損や取引先調整への悪影響が懸念されます。'
      }
    ],
    reasons: [
      '映像内に未発表製品の試作パッケージおよび「社外秘」ラベルが視認可能な状態で含まれています。',
      '「発表会まで内緒」という文言が、無許可リークや内部統制不備を連想させる表現になっています。',
      '「見た目まだ調整中」といったネガティブ寄りの個人所感が製品ブランドイメージを下げる可能性があります。'
    ],
    actions: [
      '広報・法務担当の事前承認が取れるまで、製品本体や社外秘ラベルが映る映像の公開を保留してください。',
      'ティザー告知を行う場合は、シルエット演出や公式承認済みの告知文面へ差し替えてください。',
      '「内緒」「先行リーク」を想起させるハッシュタグを削除し、正式発表日の期待感を高める表現に修正してください。'
    ],
    fix: '来月の新商品発表に向けて開発チーム一同、鋭意準備を進めております！正式発表をどうぞ楽しみにお待ちください。 #新商品予告 #開発中'
  },
  safe: {
    key: 'safe',
    name: 'sample_03_safe.mp4 [安全]',
    type: 'video',
    url: 'videos/sample_03_safe.mp4',
    text: '本日も元気に営業中！淹れたての季節限定ラテをご用意して、皆様のご来店を心よりお待ちしております。 #カフェ巡り #自家製ラテ #本日営業中 #癒し時間',
    decisionLevel: 'safe',
    finalDecision: '承認',
    subText: '問題なし：投稿承認 (3:0 ALL SAFE)',
    riskScore: 8,
    results: [
      {
        id: 1,
        logs: ['> CHECKING COMPLIANCE...', '> CLEAR: 法令・衛生違反なし', '> PRIVACY: 個人情報映り込みなし'],
        judge: 'SAFE',
        summary: '著作権・個人情報・衛生面・誇大広告のいずれにおいても問題要素は検出されませんでした。'
      },
      {
        id: 2,
        logs: ['> SCANNING SOCIAL DATA...', '> SENTIMENT: 非常にポジティブ (94%)', '> TREND: 炎上リスク極めて低い'],
        judge: 'SAFE',
        summary: '親しみやすく誠実なトーンであり、SNSユーザーから好意的な反応・来店意欲の向上が見込まれます。'
      },
      {
        id: 3,
        logs: ['> EVALUATING IMPACT...', '> BRAND: 店舗好感度向上', '> STATUS: 公開基準を完全クリア'],
        judge: 'SAFE',
        summary: 'ブランドイメージの向上に寄与する健全なプロモーション投稿です。このまま公開して問題ありません。'
      }
    ],
    reasons: [
      '炎上・コンプライアンス違反につながる危険表現や不適切映像は検出されませんでした。',
      '第三者の顔・個人情報・機密情報の映り込みもなく、安全な広報コンテンツです。'
    ],
    actions: [
      'このままSNSへ投稿して問題ありません。',
      '公開後の来店促進のため、営業時間やアクセス情報を返信欄・プロフィールに併記するとさらに効果的です。'
    ],
    fix: ''
  }
};

/**
 * 判定レベルの深刻度ランクを取得する
 * @param {'safe' | 'warning' | 'reject'} level 判定レベル
 * @returns {number} 深刻度ランク（0: safe, 1: warning, 2: reject）
 */
function getDecisionSeverityRank(level) {
  if (level === 'reject') return 2;
  if (level === 'warning') return 1;
  return 0;
}

/**
 * ファイルオブジェクトから動画・画像の種別を判定する（MIME空文字時は拡張子で補完）
 * @param {File | { name?: string, type?: string }} file 対象ファイル
 * @returns {'video' | 'image' | null} メディア種別（非対応時はnull）
 */
function detectMediaType(file) {
  if (!file) return null;
  const mime = typeof file.type === 'string' ? file.type.toLowerCase() : '';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('image/')) return 'image';

  // Windows等では一部動画・画像ファイルのMIMEタイプが空文字やoctet-streamになるため拡張子を確認
  if (!mime || mime === 'application/octet-stream') {
    const fileName = typeof file.name === 'string' ? file.name.toLowerCase() : '';
    if (/\.(mp4|webm|mov|m4v|ogv|mkv|avi)$/.test(fileName)) return 'video';
    if (/\.(png|jpe?g|gif|webp|avif|bmp|svg)$/.test(fileName)) return 'image';
  }
  return null;
}

/**
 * カスタム入力テキストおよび添付メディアに応じた動的リスク判定データを構築する
 * @param {object} baseData 現在のメディア情報
 * @param {string} rawText ユーザーが入力したテキスト
 * @returns {object} MAGI審議用データ
 */
function buildAnalysisPayload(baseData, rawText) {
  const trimmedText = (rawText || '').trim();
  const preset = baseData && baseData.key ? SAMPLE_PRESETS[baseData.key] : null;

  // プリセット動画かつテキスト未改変の場合はプリセット固有の高精度レポートを使用
  if (preset && trimmedText === preset.text.trim()) {
    return { ...preset, text: trimmedText };
  }

  // プリセット動画が添付されておりテキストが空の場合は、動画映像側の解析結果を維持する
  if (preset && !trimmedText) {
    return {
      ...preset,
      text: '（テキスト未入力・動画映像解析）'
    };
  }

  // カスタム動画またはテキスト編集時はキーワード解析で動的に判定
  const highRiskKeywords = ['冷蔵庫', 'バイトテロ', '炎上', '晒', 'バカ', '死ね', '衛生', '無断転載', '不衛生', '暴言', '違法', '万引き'];
  const warningKeywords = ['社外秘', '未発表', '内緒', '試作', 'リーク', '裏話', 'ステマ', '秘密', '限定公開', '絶対痩せる', '100%治る'];

  const matchedHigh = highRiskKeywords.filter((word) => trimmedText.includes(word));
  const matchedWarn = warningKeywords.filter((word) => trimmedText.includes(word));
  const textLevel = matchedHigh.length > 0 ? 'reject' : matchedWarn.length > 0 ? 'warning' : 'safe';

  // 危険・要注意プリセット動画が添付されたままテキストのみ編集された場合、映像側のリスクを下回らないよう保護する
  if (preset && getDecisionSeverityRank(preset.decisionLevel) >= getDecisionSeverityRank(textLevel) && preset.decisionLevel !== 'safe') {
    const extraReasons = [];
    if (matchedHigh.length > 0 && preset.decisionLevel !== 'reject') {
      extraReasons.push(`編集テキストからも高リスク表現（${matchedHigh.join('、')}）が検出されました。`);
    } else if (matchedWarn.length > 0 && preset.decisionLevel === 'reject') {
      extraReasons.push(`編集テキスト内に要確認表現（${matchedWarn.join('、')}）も含まれています。`);
    }
    return {
      ...preset,
      text: trimmedText,
      subText: `${preset.subText}（映像リスク継続検知）`,
      reasons: [...preset.reasons, ...extraReasons]
    };
  }

  if (matchedHigh.length > 0) {
    return {
      ...baseData,
      text: trimmedText || '（テキスト未入力・メディア解析）',
      decisionLevel: 'reject',
      finalDecision: '否決',
      subText: '炎上リスク：極大 (2:1 REJECT - カスタム解析)',
      riskScore: Math.min(98, 84 + matchedHigh.length * 6),
      results: [
        {
          id: 1,
          logs: ['> CHECKING COMPLIANCE...', `> ALERT: 危険語検知 (${matchedHigh[0]})`, '> POLICY: 投稿基準違反'],
          judge: 'REJECT',
          summary: `コンプライアンス・公序良俗に抵触する恐れのある表現「${matchedHigh.join(' / ')}」を検知しました。`
        },
        {
          id: 2,
          logs: ['> SCANNING SOCIAL DATA...', '> SENTIMENT: 強い批判・拡散予測', '> RISK: 高速炎上パターン一致'],
          judge: 'REJECT',
          summary: '批判的引用やスクリーンショット拡散を誘発しやすい構成のため、公開直後の炎上リスクが極めて高い状態です。'
        },
        {
          id: 3,
          logs: ['> EVALUATING IMPACT...', '> IMPACT: ブランド・信用毀損大', '> ACTION: 公開差し止め推奨'],
          judge: 'WARNING',
          summary: '企業・個人アカウントの信頼性低下につながるため、内容の抜本的な見直しまたは公開中止が必要です。'
        }
      ],
      reasons: [
        `高リスク表現（${matchedHigh.join('、')}）が投稿内容から検出されました。`,
        '第三者に不快感や法的・衛生的な懸念を与え、批判が集中する可能性が高い構成です。'
      ],
      actions: [
        '該当表現および問題となり得る映像箇所を削除した上で再審査してください。',
        '公開前に第三者または広報担当者によるダブルチェックを行ってください。'
      ],
      fix: '※危険語や不適切行為を示唆する表現を削除し、事実に基づいた誠実な表現へ書き換えてください。'
    };
  }

  if (matchedWarn.length > 0) {
    return {
      ...baseData,
      text: trimmedText || '（テキスト未入力・メディア解析）',
      decisionLevel: 'warning',
      finalDecision: '警告',
      subText: '要注意：一部表現・情報統制リスク検知 (カスタム解析)',
      riskScore: Math.min(78, 56 + matchedWarn.length * 7),
      results: [
        {
          id: 1,
          logs: ['> CHECKING COMPLIANCE...', `> CAUTION: 要確認語 (${matchedWarn[0]})`, '> CHECK: 公開権限の確認が必要'],
          judge: 'WARNING',
          summary: `機密管理または景品表示法等の観点から事前確認が必要なキーワード「${matchedWarn.join(' / ')}」を検知しました。`
        },
        {
          id: 2,
          logs: ['> SCANNING SOCIAL DATA...', '> SENTIMENT: 賛否両論リスク', '> TREND: 誤解拡散に注意'],
          judge: 'WARNING',
          summary: '受け手によっては不適切な情報公開や誇張表現と捉えられる余地があります。'
        },
        {
          id: 3,
          logs: ['> EVALUATING IMPACT...', '> IMPACT: 中程度リスク', '> STATUS: 表現調整で公開可能'],
          judge: 'SAFE',
          summary: '重大炎上には至りにくいものの、誤解を防ぐ追記・修正を行うことで安全に公開できます。'
        }
      ],
      reasons: [
        `注意が必要な表現（${matchedWarn.join('、')}）が含まれています。`,
        '公開許可の有無や根拠表記が不十分な場合、指摘・クレームの対象となる恐れがあります。'
      ],
      actions: [
        '公開許可・事実根拠を確認し、誤解を招く断定表現や秘密漏洩を連想させる文言を修正してください。',
        'PR投稿や試作紹介の場合は、関係性を明示する表現へ調整してください。'
      ],
      fix: '関係各所の確認を経た公式情報として、誤解を招かない丁寧な表現に整えて公開することを推奨します。'
    };
  }

  return {
    ...baseData,
    text: trimmedText || '（テキスト未入力・メディア解析）',
    decisionLevel: 'safe',
    finalDecision: '承認',
    subText: '問題なし：投稿承認 (3:0 ALL SAFE - カスタム解析)',
    riskScore: 12,
    results: [
      {
        id: 1,
        logs: ['> CHECKING COMPLIANCE...', '> CLEAR: 違反表現未検出', '> STATUS: 基準適合'],
        judge: 'SAFE',
        summary: '投入データから明確なコンプライアンス違反や不適切表現は検出されませんでした。'
      },
      {
        id: 2,
        logs: ['> SCANNING SOCIAL DATA...', '> SENTIMENT: ニュートラル〜良好', '> RISK: 低リスク判定'],
        judge: 'SAFE',
        summary: '世論反発を招く挑発的要素はなく、安全圏のコミュニケーションと判断されます。'
      },
      {
        id: 3,
        logs: ['> EVALUATING IMPACT...', '> BRAND: 悪影響なし', '> STATUS: 公開可能'],
        judge: 'SAFE',
        summary: 'ブランド毀損リスクは極めて低く、公開可能な状態と評価されました。'
      }
    ],
    reasons: [
      '重大な炎上リスク・法令違反表現は検出されませんでした。',
      'カスタム投入データとして安全圏の評価基準を満たしています。'
    ],
    actions: [
      'このまま投稿して問題ありません。',
      '背景の映り込みやBGM著作権のみ最終目視確認を行うとより万全です。'
    ],
    fix: ''
  };
}

/**
 * アプリケーション全体の初期化処理
 */
function initMagiApp() {
  const soundEngine = new MagiSoundEngine();

  // DOM参照の取得
  const bootScreen = document.getElementById('boot-screen');
  const bootLoaderStatus = document.getElementById('boot-loader-status');
  const bootLoaderPercent = document.getElementById('boot-loader-percent');
  const bootLoaderFill = document.getElementById('boot-loader-fill');
  const btnBootStart = document.getElementById('btn-boot-start');

  const magiContainer = document.getElementById('magi-container');
  const btnSoundToggle = document.getElementById('btn-sound-toggle');
  const soundToggleLabel = document.getElementById('sound-toggle-label');

  const phaseInput = document.getElementById('phase-input');
  const phaseAnalysis = document.getElementById('phase-analysis');
  const phaseDecision = document.getElementById('phase-decision');

  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('file-input');
  const dropDefault = document.getElementById('drop-default');
  const mediaPreview = document.getElementById('media-preview');
  const previewImg = document.getElementById('preview-img');
  const previewVideo = document.getElementById('preview-video');
  const mediaName = document.getElementById('media-name');
  const btnRemoveMedia = document.getElementById('btn-remove-media');
  const presetButtons = Array.from(document.querySelectorAll('.btn-preset'));
  const postText = document.getElementById('post-text');
  const inputError = document.getElementById('input-error');
  const btnRunScan = document.getElementById('btn-run-scan');

  const magiStageViewport = document.getElementById('magi-stage-viewport');
  const magiPerfectContainer = document.getElementById('magi-perfect-container');
  const magiStatusBox = document.getElementById('magi-status-box');
  const impactOverlay = document.getElementById('impact-overlay');
  const impactVerdict = document.getElementById('impact-verdict');
  const impactSub = document.getElementById('impact-sub');
  const analysisActions = document.getElementById('analysis-actions');
  const btnViewDecision = document.getElementById('btn-view-decision');
  const btnResetFromAnalysis = document.getElementById('btn-reset-from-analysis');

  const decisionHero = document.getElementById('decision-hero');
  const decisionTimestamp = document.getElementById('decision-timestamp');
  const decisionResult = document.getElementById('decision-result');
  const decisionSub = document.getElementById('decision-sub');
  const riskScoreText = document.getElementById('risk-score-text');
  const riskMeterFill = document.getElementById('risk-meter-fill');
  const decisionTriadGrid = document.getElementById('decision-triad-grid');
  const decisionPreviewVideo = document.getElementById('decision-preview-video');
  const decisionPreviewImg = document.getElementById('decision-preview-img');
  const decisionMediaEmpty = document.getElementById('decision-media-empty');
  const decisionMediaName = document.getElementById('decision-media-name');
  const decisionCaptionText = document.getElementById('decision-caption-text');
  const reasonList = document.getElementById('reason-list');
  const actionList = document.getElementById('action-list');
  const rewriteBox = document.getElementById('rewrite-box');
  const fixText = document.getElementById('fix-text');
  const btnCopyRewrite = document.getElementById('btn-copy-rewrite');
  const btnBackToMagi = document.getElementById('btn-back-to-magi');
  const btnReset = document.getElementById('btn-reset');

  // アプリケーション状態
  let currentMedia = { ...SAMPLE_PRESETS.reject };
  let activeObjectUrl = null;
  let activeSessionId = 0;
  let lastEvaluatedData = null;
  let isBootCompleted = !bootScreen;

  /**
   * 起動ロード演出（0%→100%→ACCANインパクト→STARTボタン表示）を実行する
   */
  function runBootSequence() {
    if (!bootScreen) return;

    const loadDurationMs = 540;
    const startedAt = performance.now();

    function updateProgress(now) {
      if (isBootCompleted) return;
      const ratio = Math.min(1, (now - startedAt) / loadDurationMs);
      const eased = 1 - Math.pow(1 - ratio, 2.2);
      const percent = Math.round(eased * 100);
      if (bootLoaderFill) bootLoaderFill.style.width = `${percent}%`;
      if (bootLoaderPercent) bootLoaderPercent.textContent = `${percent}%`;

      if (ratio < 1) {
        requestAnimationFrame(updateProgress);
        return;
      }

      // 100%到達：ACCANロゴが「バーン！」と出現（自動再生許可環境ではここでTudumも鳴る）
      if (bootLoaderStatus) bootLoaderStatus.textContent = 'SYSTEM READY // ONLINE';
      bootScreen.classList.add('is-impact');
      soundEngine.tryAutoPlayTudum();

      // ロゴ着地の余韻後にSTARTボタンを表示
      setTimeout(() => {
        if (isBootCompleted) return;
        bootScreen.classList.add('is-ready');
        if (btnBootStart) {
          btnBootStart.focus({ preventScroll: true });
        }
      }, 420);
    }

    requestAnimationFrame(updateProgress);
  }

  /**
   * 起動画面のSTART押下時にネトフリ風重厚Tudumサウンド＆フラッシュ演出で本編へ遷移する
   */
  function dismissBootScreen() {
    if (!bootScreen || isBootCompleted) return;
    isBootCompleted = true;
    if (btnBootStart) {
      btnBootStart.disabled = true;
      btnBootStart.textContent = '[ LAUNCHING... ]';
    }

    // ユーザー操作同期で100%確実に「ドゥ・ドゥーーーン……！」を鳴らす
    soundEngine.playTudum();

    // 2打目「ドゥーーーン！」(240ms)に合わせてACCANロゴを一閃フラッシュさせる
    setTimeout(() => {
      bootScreen.classList.add('is-tudum-hit');
    }, 220);

    // 重厚な余韻を響かせながら本編へフェード遷移
    setTimeout(() => {
      bootScreen.classList.add('is-exiting');
      document.body.classList.remove('is-booting');

      if (currentMedia.url && currentMedia.type === 'video') {
        previewVideo.play().catch(() => {});
      }
    }, 760);

    setTimeout(() => {
      bootScreen.style.display = 'none';
    }, 1220);
  }

  if (btnBootStart) {
    btnBootStart.addEventListener('click', dismissBootScreen);
  }

  /**
   * サウンドON/OFFボタンの制御
   */
  btnSoundToggle.addEventListener('click', () => {
    const nextEnabled = !soundEngine.isEnabled;
    soundEngine.setEnabled(nextEnabled);
    btnSoundToggle.classList.toggle('is-on', nextEnabled);
    btnSoundToggle.classList.toggle('is-off', !nextEnabled);
    btnSoundToggle.setAttribute('aria-pressed', String(nextEnabled));
    soundToggleLabel.textContent = nextEnabled ? 'SOUND: ON' : 'SOUND: OFF';
  });

  /**
   * PC・タブレット・スマホの画面幅および画面高さに応じてMAGIステージ（920x600）を等比スケーリングする
   */
  function fitMagiStage() {
    if (!magiStageViewport || !magiPerfectContainer) return;
    const availableWidth = magiStageViewport.clientWidth;
    if (availableWidth <= 0) return;
    const baseWidth = 920;
    const baseHeight = 600;
    const widthScale = availableWidth / baseWidth;
    const hasActions = analysisActions && analysisActions.style.display !== 'none';
    const isShortLandscape = window.innerHeight <= 500;
    const reservedVerticalSpace = isShortLandscape
      ? (hasActions ? 120 : 68)
      : (hasActions ? 176 : 108);
    const availableHeight = Math.max(180, window.innerHeight - reservedVerticalSpace);
    const heightScale = availableHeight / baseHeight;
    const scale = Math.min(1, widthScale, heightScale);
    magiPerfectContainer.style.transform = `scale(${scale})`;
    magiStageViewport.style.height = `${Math.ceil(baseHeight * scale)}px`;
  }

  window.addEventListener('resize', fitMagiStage);
  window.addEventListener('orientationchange', () => {
    setTimeout(fitMagiStage, 120);
  });

  /**
   * フェーズ表示を切り替える
   * @param {'input' | 'analysis' | 'decision'} targetPhase 表示対象フェーズ
   */
  function switchPhase(targetPhase) {
    phaseInput.style.display = targetPhase === 'input' ? 'block' : 'none';
    phaseAnalysis.style.display = targetPhase === 'analysis' ? 'block' : 'none';
    phaseDecision.style.display = targetPhase === 'decision' ? 'block' : 'none';

    if (targetPhase !== 'input') {
      previewVideo.pause();
    }
    if (targetPhase !== 'decision') {
      decisionPreviewVideo.pause();
    }
    if (targetPhase === 'analysis') {
      fitMagiStage();
      requestAnimationFrame(fitMagiStage);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /**
   * エラー表示を制御する
   * @param {string} message 表示メッセージ（空文字で非表示）
   */
  function showInputError(message) {
    if (!message) {
      inputError.style.display = 'none';
      inputError.textContent = '';
      return;
    }
    inputError.textContent = message;
    inputError.style.display = 'block';
  }

  /**
   * メディアデータをプレビュー欄に反映する
   * @param {object} data メディア情報
   * @param {boolean} updateText 投稿テキスト欄も更新するか
   */
  function setMediaData(data, updateText = true) {
    currentMedia = { ...data };
    showInputError('');

    // アクティブなプリセットボタンを更新
    presetButtons.forEach((btn) => {
      const key = btn.getAttribute('data-preset');
      btn.classList.toggle('is-active', Boolean(data.key && key === data.key));
    });

    if (updateText && typeof data.text === 'string') {
      postText.value = data.text;
    }

    if (!data.url) {
      mediaPreview.style.display = 'none';
      dropDefault.style.display = 'block';
      previewVideo.pause();
      previewVideo.removeAttribute('src');
      previewImg.removeAttribute('src');
      return;
    }

    mediaName.textContent = data.name;
    dropDefault.style.display = 'none';
    mediaPreview.style.display = 'block';

    if (data.type === 'video') {
      previewImg.style.display = 'none';
      previewVideo.style.display = 'block';
      previewVideo.src = data.url;
      previewVideo.load();
      previewVideo.play().catch(() => {
        // 自動再生が制限された場合はコントロールからの再生を待機
      });
    } else {
      previewVideo.pause();
      previewVideo.style.display = 'none';
      previewImg.style.display = 'block';
      previewImg.src = data.url;
    }
  }

  /**
   * 任意のアップロードファイルを読み込む
   * @param {File} file ユーザーが選択・ドロップしたファイル
   */
  function handleUploadedFile(file) {
    if (!file) return;
    const mediaType = detectMediaType(file);
    if (!mediaType) {
      fileInput.value = '';
      showInputError('> ERROR: 動画ファイル（MP4等）または画像ファイルのみ投入可能です。');
      return;
    }

    if (activeObjectUrl) {
      URL.revokeObjectURL(activeObjectUrl);
    }
    activeObjectUrl = URL.createObjectURL(file);

    setMediaData(
      {
        key: null,
        name: file.name,
        type: mediaType,
        url: activeObjectUrl,
        text: postText.value
      },
      false
    );
    soundEngine.playClick();
  }

  // プリセットボタンクリック
  presetButtons.forEach((btn) => {
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      const presetKey = btn.getAttribute('data-preset');
      if (SAMPLE_PRESETS[presetKey]) {
        if (activeObjectUrl) {
          URL.revokeObjectURL(activeObjectUrl);
          activeObjectUrl = null;
        }
        fileInput.value = '';
        soundEngine.playClick();
        setMediaData(SAMPLE_PRESETS[presetKey], true);
      }
    });
  });

  // ドロップゾーンのクリック＆キーボード操作
  dropzone.addEventListener('click', (event) => {
    // 動画コントロールや削除ボタン操作時はファイル選択を開かない
    if (event.target.closest('video') || event.target.closest('#btn-remove-media')) {
      return;
    }
    fileInput.click();
  });

  dropzone.addEventListener('keydown', (event) => {
    // 子要素（削除ボタンや動画コントロール）からのバブリングは無視する
    if (event.target !== dropzone) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });

  // ドラッグ＆ドロップ対応
  dropzone.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropzone.classList.add('is-dragover');
  });

  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('is-dragover');
  });

  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzone.classList.remove('is-dragover');
    const droppedFile = event.dataTransfer && event.dataTransfer.files ? event.dataTransfer.files[0] : null;
    if (droppedFile) {
      handleUploadedFile(droppedFile);
    }
  });

  fileInput.addEventListener('change', (event) => {
    const selectedFile = event.target.files ? event.target.files[0] : null;
    if (selectedFile) {
      handleUploadedFile(selectedFile);
    }
  });

  btnRemoveMedia.addEventListener('click', (event) => {
    event.stopPropagation();
    soundEngine.playClick();
    if (activeObjectUrl) {
      URL.revokeObjectURL(activeObjectUrl);
      activeObjectUrl = null;
    }
    fileInput.value = '';
    setMediaData({ key: null, name: '', type: null, url: '', text: postText.value }, false);
  });

  /**
   * 指定ミリ秒待機するヘルパー
   * @param {number} ms 待機時間（ミリ秒）
   * @returns {Promise<void>}
   */
  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * 審議画面（フェーズ2）の各パネル表示を初期化する
   */
  function resetAnalysisPanels() {
    impactOverlay.className = 'resolution-impact-overlay';
    analysisActions.style.display = 'none';
    magiStatusBox.textContent = '審議中';
    magiStatusBox.className = 'magi-status-box blinking';

    [1, 2, 3].forEach((id) => {
      const panelEl = document.getElementById(`ai-panel-${id}`);
      const logEl = document.getElementById(`ai-log-${id}`);
      const judgeEl = document.getElementById(`ai-judge-${id}`);

      panelEl.classList.remove('panel-state-analyzing', 'panel-state-reject', 'panel-state-warning', 'panel-state-safe');
      logEl.innerHTML = '<span class="log-line">&gt; INITIALIZING...<span class="log-cursor"></span></span>';
      judgeEl.className = 'ai-judgement';
      judgeEl.textContent = '';
    });
  }

  /**
   * コンテナ全体のアラート発光演出をトリガーする
   * @param {'reject' | 'warning' | 'safe'} level 総合判定レベル
   */
  function triggerContainerFlash(level) {
    magiContainer.classList.remove('alert-flash-reject', 'alert-flash-warning', 'alert-flash-safe');
    void magiContainer.offsetWidth;
    magiContainer.classList.add(`alert-flash-${level}`);
  }

  /**
   * MAGI 3AI非同期審議シーケンスを実行し、決議完了演出後にフェーズ3へ自動遷移する
   * @param {object} data 審議対象データ
   * @param {number} sessionId 実行セッションID
   */
  async function runAnalysisSequence(data, sessionId) {
    soundEngine.playScanStart();

    // 3つのAIパネルをわずかにずらして並行審議実行
    const panelPromises = data.results.map(async (resultItem, index) => {
      await wait(index * 420);
      if (sessionId !== activeSessionId) return;

      const panelEl = document.getElementById(`ai-panel-${resultItem.id}`);
      const logEl = document.getElementById(`ai-log-${resultItem.id}`);
      const judgeEl = document.getElementById(`ai-judge-${resultItem.id}`);

      panelEl.classList.add('panel-state-analyzing');

      // 各ログ行を順番にタイピング風に表示
      for (let i = 0; i < resultItem.logs.length; i += 1) {
        await wait(620 + Math.random() * 340);
        if (sessionId !== activeSessionId) return;

        // 既存カーソルを削除して新規行を追加
        const oldCursor = logEl.querySelector('.log-cursor');
        if (oldCursor) oldCursor.remove();

        const lineEl = document.createElement('span');
        lineEl.className = 'log-line';
        lineEl.textContent = resultItem.logs[i];

        const cursorEl = document.createElement('span');
        cursorEl.className = 'log-cursor';
        lineEl.appendChild(cursorEl);
        logEl.appendChild(lineEl);

        soundEngine.playLogTick(index);
      }

      await wait(680);
      if (sessionId !== activeSessionId) return;

      // 判定確定：スキャン停止・パネル色変化・バッジスタンプ・効果音
      const finalCursor = logEl.querySelector('.log-cursor');
      if (finalCursor) finalCursor.remove();

      const verdictKey = resultItem.judge.toLowerCase();
      panelEl.classList.remove('panel-state-analyzing');
      panelEl.classList.add(`panel-state-${verdictKey}`);

      judgeEl.textContent = resultItem.judge;
      judgeEl.classList.add(`judge-${verdictKey}`, 'is-visible');
      soundEngine.playPanelVerdict(resultItem.judge);
    });

    await Promise.all(panelPromises);
    if (sessionId !== activeSessionId) return;

    // 決議完了ステータス更新＋インパクト演出
    await wait(650);
    if (sessionId !== activeSessionId) return;

    const level = data.decisionLevel;
    magiStatusBox.textContent = '決議完了';
    magiStatusBox.className = `magi-status-box is-complete-${level}`;

    impactVerdict.textContent = data.finalDecision.split('').join(' ');
    impactSub.textContent = '詳細リスクレポートへ自動移行します...';
    impactOverlay.className = `resolution-impact-overlay level-${level} is-active`;

    triggerContainerFlash(level);
    soundEngine.playResolutionImpact(level);

    // インパクト表示後に自動で最終決議専用画面へ切り替え
    await wait(2150);
    if (sessionId !== activeSessionId) return;

    impactOverlay.classList.remove('is-active');
    analysisActions.style.display = 'flex';
    switchPhase('decision');
    renderFinalDecisionScreen(data);
  }

  /**
   * フェーズ3（最終決議専用画面）のコンテンツを描画する
   * @param {object} data 審議結果データ
   */
  function renderFinalDecisionScreen(data) {
    lastEvaluatedData = data;
    const level = data.decisionLevel;
    const now = new Date();
    const timeLabel = now.toTimeString().slice(0, 8);

    decisionTimestamp.textContent = `TIMESTAMP: ${timeLabel}`;
    decisionHero.className = `decision-hero level-${level}`;
    decisionResult.textContent = data.finalDecision;
    decisionSub.textContent = data.subText;
    riskScoreText.textContent = `${data.riskScore} / 100`;

    // メーターバーを確実に0%からアニメーション表示する
    riskMeterFill.style.width = '0%';
    const targetWidth = `${Math.max(4, Math.min(100, data.riskScore))}%`;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        riskMeterFill.style.width = targetWidth;
      });
    });

    // 3AI個別審議カードの生成
    decisionTriadGrid.innerHTML = '';
    data.results.forEach((item) => {
      const profile = AI_NODE_PROFILES[item.id];
      const verdictKey = item.judge.toLowerCase();
      const card = document.createElement('div');
      card.className = 'triad-card';
      card.innerHTML = `
        <div class="triad-card-header">
          <div>
            <div class="triad-card-name">${profile.name}</div>
            <div class="triad-card-model">${profile.model}</div>
          </div>
          <span class="triad-verdict-pill pill-${verdictKey}">${item.judge}</span>
        </div>
        <div class="triad-card-role">${profile.role}</div>
        <p class="triad-card-summary"></p>
      `;
      card.querySelector('.triad-card-summary').textContent = item.summary;
      decisionTriadGrid.appendChild(card);
    });

    // 対象メディア＆投稿テキストの反映
    decisionMediaName.textContent = data.name || 'TEXT SUBMISSION';
    decisionCaptionText.textContent = data.text;

    if (data.url && data.type === 'video') {
      decisionPreviewImg.style.display = 'none';
      decisionMediaEmpty.style.display = 'none';
      decisionPreviewVideo.style.display = 'block';
      decisionPreviewVideo.src = data.url;
      decisionPreviewVideo.load();
    } else if (data.url && data.type === 'image') {
      decisionPreviewVideo.pause();
      decisionPreviewVideo.style.display = 'none';
      decisionMediaEmpty.style.display = 'none';
      decisionPreviewImg.style.display = 'block';
      decisionPreviewImg.src = data.url;
    } else {
      decisionPreviewVideo.pause();
      decisionPreviewVideo.style.display = 'none';
      decisionPreviewImg.style.display = 'none';
      decisionMediaEmpty.style.display = 'flex';
    }

    // 詳細リスク要因リスト
    reasonList.innerHTML = '';
    data.reasons.forEach((reasonText) => {
      const li = document.createElement('li');
      li.textContent = reasonText;
      reasonList.appendChild(li);
    });

    // 改善アクションリスト
    actionList.innerHTML = '';
    (data.actions || []).forEach((actionText) => {
      const li = document.createElement('li');
      li.textContent = actionText;
      actionList.appendChild(li);
    });

    // 推奨リライト案（存在する場合のみ表示）
    if (data.fix) {
      rewriteBox.style.display = 'block';
      fixText.textContent = data.fix;
      btnCopyRewrite.textContent = '[ COPY ]';
    } else {
      rewriteBox.style.display = 'none';
      fixText.textContent = '';
    }
  }

  // 判定開始ボタン
  btnRunScan.addEventListener('click', () => {
    const caption = postText.value.trim();
    if (!currentMedia.url && !caption) {
      showInputError('> ERROR: サンプル動画を選択するか、ファイルまたは投稿テキストを入力してください。');
      return;
    }

    showInputError('');
    activeSessionId += 1;
    const currentSession = activeSessionId;
    const evaluationPayload = buildAnalysisPayload(currentMedia, caption);

    resetAnalysisPanels();
    switchPhase('analysis');
    runAnalysisSequence(evaluationPayload, currentSession);
  });

  // 最終決議画面 → MAGI審議画面に戻る
  btnBackToMagi.addEventListener('click', () => {
    soundEngine.playClick();
    impactOverlay.classList.remove('is-active');
    analysisActions.style.display = 'flex';
    switchPhase('analysis');
  });

  // MAGI審議画面 → 最終決議レポートを再表示
  btnViewDecision.addEventListener('click', () => {
    if (!lastEvaluatedData) return;
    soundEngine.playClick();
    switchPhase('decision');
  });

  /**
   * テキストをクリップボードへコピーする（非HTTPS環境向けexecCommandフォールバック付き）
   * @param {string} text コピー対象文字列
   * @returns {Promise<boolean>} コピー成功時true
   */
  async function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_clipboardError) {
        // 権限未許可や非セキュアコンテキストではtextareaフォールバックへ進む
      }
    }

    try {
      const tempTextarea = document.createElement('textarea');
      tempTextarea.value = text;
      tempTextarea.setAttribute('readonly', '');
      tempTextarea.style.position = 'fixed';
      tempTextarea.style.top = '-9999px';
      tempTextarea.style.left = '-9999px';
      document.body.appendChild(tempTextarea);
      tempTextarea.focus();
      tempTextarea.select();
      const succeeded = document.execCommand('copy');
      document.body.removeChild(tempTextarea);
      return Boolean(succeeded);
    } catch (_fallbackError) {
      return false;
    }
  }

  let copyFeedbackTimerId = null;

  // 推奨リライト案のコピーボタン
  btnCopyRewrite.addEventListener('click', async () => {
    if (!fixText.textContent) return;
    soundEngine.playClick();
    if (copyFeedbackTimerId !== null) {
      clearTimeout(copyFeedbackTimerId);
    }
    const copied = await copyTextToClipboard(fixText.textContent);
    btnCopyRewrite.textContent = copied ? '[ COPIED! ]' : '[ FAILED ]';
    copyFeedbackTimerId = setTimeout(() => {
      btnCopyRewrite.textContent = '[ COPY ]';
      copyFeedbackTimerId = null;
    }, 1600);
  });

  // 新規データ投入（リセット）処理
  function resetToInputPhase() {
    activeSessionId += 1;
    soundEngine.stopAnalysisAmbience();
    soundEngine.playClick();
    impactOverlay.classList.remove('is-active');
    switchPhase('input');
  }

  window.addEventListener('pagehide', () => {
    soundEngine.stopAnalysisAmbience();
  });

  btnReset.addEventListener('click', resetToInputPhase);
  btnResetFromAnalysis.addEventListener('click', resetToInputPhase);

  // 初期サンプル（炎上リスク極大デモ動画）をセットし、起動ロード演出を開始
  setMediaData(SAMPLE_PRESETS.reject, true);
  if (!isBootCompleted) {
    previewVideo.pause();
    runBootSequence();
  }
}

// ブラウザ環境で初期化を実行（Node.jsテスト読込時の安全ガード付き）
if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', initMagiApp);
}

// 自動テスト用のエクスポート（CommonJS環境）
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { SAMPLE_PRESETS, AI_NODE_PROFILES, buildAnalysisPayload, detectMediaType, MagiSoundEngine };
}
