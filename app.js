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
 * MAGI風サウンド合成エンジン（外部音声ファイル不要）
 */
class MagiSoundEngine {
  constructor() {
    this.isEnabled = true;
    this.audioContext = null;
  }

  /**
   * AudioContextを初期化する（ユーザー操作時に自動復帰）
   * @returns {AudioContext | null} 利用可能なAudioContext
   */
  ensureContext() {
    if (!this.isEnabled) return null;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this.audioContext) {
        this.audioContext = new AudioCtx();
      }
      if (this.audioContext.state === 'suspended') {
        this.audioContext.resume();
      }
      return this.audioContext;
    } catch (_error) {
      return null;
    }
  }

  /**
   * サウンドON/OFFを切り替える
   * @param {boolean} enabled 有効化する場合true
   */
  setEnabled(enabled) {
    this.isEnabled = Boolean(enabled);
    if (this.isEnabled) {
      this.ensureContext();
      this.playClick();
    }
  }

  /**
   * 単音トーンをスケジュール再生する
   * @param {object} options 発音パラメータ
   */
  playTone({ frequency = 880, endFrequency = null, duration = 0.08, type = 'square', volume = 0.08, delay = 0 }) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delay;
      const oscillator = ctx.createOscillator();
      const gainNode = ctx.createGain();

      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, now);
      if (endFrequency !== null) {
        oscillator.frequency.exponentialRampToValueAtTime(Math.max(40, endFrequency), now + duration);
      }

      gainNode.gain.setValueAtTime(0.0001, now);
      gainNode.gain.linearRampToValueAtTime(volume, now + 0.008);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      oscillator.connect(gainNode);
      gainNode.connect(ctx.destination);

      oscillator.start(now);
      oscillator.stop(now + duration + 0.02);
    } catch (_error) {
      // オーディオ再生不可環境では無音で継続する
    }
  }

  /** UIクリック時の短い電子音 */
  playClick() {
    this.playTone({ frequency: 1180, endFrequency: 1520, duration: 0.04, type: 'triangle', volume: 0.06 });
  }

  /** 審議開始時のシステム起動シーケンス音 */
  playScanStart() {
    this.playTone({ frequency: 440, endFrequency: 660, duration: 0.11, type: 'sawtooth', volume: 0.06, delay: 0 });
    this.playTone({ frequency: 660, endFrequency: 880, duration: 0.11, type: 'sawtooth', volume: 0.06, delay: 0.1 });
    this.playTone({ frequency: 880, endFrequency: 1320, duration: 0.16, type: 'square', volume: 0.05, delay: 0.2 });
  }

  /** ログ出力時の軽量テレメトリ音 */
  playLogTick(panelIndex) {
    const baseFrequencies = [740, 880, 1020];
    const freq = baseFrequencies[panelIndex % baseFrequencies.length];
    this.playTone({ frequency: freq, duration: 0.032, type: 'square', volume: 0.032 });
  }

  /**
   * 各AIパネルの個別判定確定音
   * @param {'REJECT' | 'WARNING' | 'SAFE'} verdict 判定結果
   */
  playPanelVerdict(verdict) {
    if (verdict === 'REJECT') {
      this.playTone({ frequency: 240, endFrequency: 185, duration: 0.16, type: 'sawtooth', volume: 0.09, delay: 0 });
      this.playTone({ frequency: 340, endFrequency: 220, duration: 0.18, type: 'square', volume: 0.075, delay: 0.12 });
    } else if (verdict === 'WARNING') {
      this.playTone({ frequency: 620, duration: 0.09, type: 'triangle', volume: 0.08, delay: 0 });
      this.playTone({ frequency: 465, duration: 0.12, type: 'triangle', volume: 0.08, delay: 0.11 });
    } else {
      this.playTone({ frequency: 523.25, duration: 0.09, type: 'sine', volume: 0.08, delay: 0 });
      this.playTone({ frequency: 783.99, duration: 0.16, type: 'sine', volume: 0.08, delay: 0.09 });
    }
  }

  /**
   * 「決議完了」インパクト演出時の警報・承認サウンド
   * @param {'reject' | 'warning' | 'safe'} level 総合判定レベル
   */
  playResolutionImpact(level) {
    if (level === 'reject') {
      // エヴァ警報風の緊急クラクション2連打
      this.playTone({ frequency: 480, endFrequency: 210, duration: 0.32, type: 'sawtooth', volume: 0.11, delay: 0 });
      this.playTone({ frequency: 260, endFrequency: 120, duration: 0.35, type: 'square', volume: 0.09, delay: 0.04 });
      this.playTone({ frequency: 480, endFrequency: 200, duration: 0.38, type: 'sawtooth', volume: 0.11, delay: 0.38 });
    } else if (level === 'warning') {
      // 注意喚起パルス3連
      this.playTone({ frequency: 720, duration: 0.12, type: 'square', volume: 0.07, delay: 0 });
      this.playTone({ frequency: 540, duration: 0.12, type: 'square', volume: 0.07, delay: 0.16 });
      this.playTone({ frequency: 720, duration: 0.22, type: 'triangle', volume: 0.08, delay: 0.32 });
    } else {
      // 承認時のクリーン和音ファンファーレ
      this.playTone({ frequency: 523.25, duration: 0.16, type: 'sine', volume: 0.08, delay: 0 });
      this.playTone({ frequency: 659.25, duration: 0.16, type: 'sine', volume: 0.08, delay: 0.09 });
      this.playTone({ frequency: 783.99, duration: 0.18, type: 'sine', volume: 0.08, delay: 0.18 });
      this.playTone({ frequency: 1046.5, duration: 0.36, type: 'triangle', volume: 0.08, delay: 0.27 });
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
    await wait(1850);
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
    soundEngine.playClick();
    impactOverlay.classList.remove('is-active');
    switchPhase('input');
  }

  btnReset.addEventListener('click', resetToInputPhase);
  btnResetFromAnalysis.addEventListener('click', resetToInputPhase);

  // 初期サンプル（炎上リスク極大デモ動画）をセット
  setMediaData(SAMPLE_PRESETS.reject, true);
}

// ブラウザ環境で初期化を実行（Node.jsテスト読込時の安全ガード付き）
if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', initMagiApp);
}

// 自動テスト用のエクスポート（CommonJS環境）
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { SAMPLE_PRESETS, AI_NODE_PROFILES, buildAnalysisPayload, detectMediaType, MagiSoundEngine };
}
