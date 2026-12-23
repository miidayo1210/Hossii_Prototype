import {
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useId,
  useCallback,
  type MutableRefObject,
  type RefObject,
} from 'react';
import { useHossiiStore } from '../../core/hooks/useHossiiStore';
import { useSpacePane } from '../../core/hooks/SpacePaneProvider';
import { useDisplayPrefs } from '../../core/contexts/DisplayPrefsContext';
import { useRouter } from '../../core/hooks/useRouter';
import { useAuth } from '../../core/contexts/useAuth';
import { useFeatureFlags } from '../../core/hooks/useFeatureFlags';
import { resolvePanePositionMode } from '../../core/utils/resolvePanePositionMode';
import { resolvePanePostFields } from '../../core/utils/resolvePanePostFields';
import { loadSpaceSettings, SPACE_SETTINGS_UPDATED_EVENT, type SpaceSettingsUpdatedDetail } from '../../core/utils/settingsStorage';
import { allPostFieldsDisabled } from '../../core/utils/postFieldSettings';
import { hasCommittedTags, isTagsFieldSatisfied, normalizeTagInput } from '../../core/utils/postTagValidation';
import { addStamp } from '../../core/utils/stampStorage';
import { upsertStampCount } from '../../core/utils/stampsApi';
import { uploadHossiiImage } from '../../core/utils/imageStorageApi';
import { generateId } from '../../core/utils';
import type { SpaceSettings } from '../../core/types/settings';
import { TopRightMenu } from '../Navigation/TopRightMenu';
import { HossiiMini } from '../Hossii/HossiiMini';
import { DrawingModal } from '../DrawingModal/DrawingModal';
import { EMOJI_BY_EMOTION } from '../../core/assets/emotions';
import { POST_FAILURE_EVENT, formatPostFailureForDisplay, type PostFailureDetail } from '../../core/utils/postFeedback';
import { DEFAULT_QUICK_EMOTIONS } from '../../core/types/space';
import type { AddHossiiInput, EmotionKey, ToastState } from '../../core/types';
import { applyPostTargetToInput } from '../../core/utils/personalSpaceTabView';
import {
  loadContinuousPost,
  loadPostBubbleColorDraft,
  saveContinuousPost,
  savePostBubbleColorDraft,
} from '../../core/utils/displayPrefsStorage';
import {
  dismissCameraCaptureNotice,
  isCameraCaptureNoticeDismissed,
} from '../../core/utils/cameraCaptureNoticeStorage';
import {
  BUBBLE_COLOR_PALETTES,
  getBubblePalette,
  type BubblePaletteId,
} from '../../core/utils/bubbleColorPalettes';
import styles from './PostScreen.module.css';
import { PostFieldLabel } from './PostFieldLabel';
import { PostPrivacyNotice } from './PostPrivacyNotice';
import { CameraCaptureNoticeModal } from './CameraCaptureNoticeModal';
import { CanvasPostEditor, type CanvasPostEditorHandle } from './CanvasPostEditor';
import {
  isWebSerialSupported,
  messageForSerialLine,
  readSerialLinesFromPort,
  requestAndOpenSerialPort,
} from '../../core/utils/webSerialArduino';

import { BUBBLE_SHAPE_PRESETS } from '../../core/assets/bubbleShapes';

// 感情のラベルマッピング（全種類）
const EMOTION_LABELS: Record<EmotionKey, string> = {
  wow: 'Wow',
  empathy: '刺さった',
  inspire: '閃いた',
  think: '気になる',
  laugh: '笑った',
  joy: 'うれしい',
  moved: 'ぐっときた',
  fun: '楽しい',
};

// Hossii のセリフプール（簡略版）
const GREETING_POOL = [
  '今日もいっしょに輝こう ⭐️',
  '来てくれてうれしすぎる〜〜！！',
  'ワクワクをひとつ、置いてってね！',
  'なんか、いいこと起きそうな予感…！',
  '気持ちボタンを押すだけでもいいんだよ〜✨',
  'ぽちっとするだけで場が広がるよ〜🌸',
  '君の一声が、誰かを救うんだよ〜！📣',
];

// 位置選択グリッドのエリアラベル（左上から右下へ）
const AREA_LABELS = ['上・左', '上・中', '上・右', '中・左', '中・中', '中・右', '下・左', '下・中', '下・右'];

// areaIndex（0〜8）からスペース上の相対座標（0〜1）を計算する
function areaToPosition(idx: number): { x: number; y: number } {
  const col = idx % 3;
  const row = Math.floor(idx / 3);
  const ranges = [
    { min: 0.05, max: 0.28 },
    { min: 0.38, max: 0.62 },
    { min: 0.72, max: 0.95 },
  ];
  const rand = (min: number, max: number) => (min + Math.random() * (max - min)) * 100;
  return { x: rand(ranges[col].min, ranges[col].max), y: rand(ranges[row].min, ranges[row].max) };
}

// F09: テキストから #タグ を抽出
// 全角 ＃ を半角 # に正規化してからマッチする
function parseHashtags(text: string): string[] {
  const normalized = text.replace(/＃/g, '#');
  const matches = normalized.match(/#[\p{L}\p{N}_]+/gu) ?? [];
  return [...new Set(matches.map((t) => t.slice(1)))];
}

type TypeBPostMode = {
  prompt: string;
  draftMessage: string;
  onDraftChange: (message: string) => void;
  onSubmit: () => void;
  submitting: boolean;
  errorMessage: string | null;
  onRetry: () => void;
  closeDisabled?: boolean;
};

type Props = {
  bubbleOnly?: boolean;
  panelMode?: 'side' | 'bottom';
  initialPosition?: { x: number; y: number };
  onClose?: () => void;
  /** Type B「つなげて作る」: PostScreen shell の簡略モード */
  typeBMode?: TypeBPostMode | null;
  /** 音声候補から開いたときのメッセージ初期値 */
  initialMessage?: string;
  /** 音声パネル候補の編集モード（保存 / 気持ちを置く） */
  speechEditMode?: boolean;
  /** 保存時に置換する元の候補文字列 */
  speechEditOriginal?: string;
  /** 保存: 候補テキストのみ更新（投稿しない） */
  onSaveSpeechDraft?: (originalCandidate: string, editedMessage: string) => void;
  /** 音声パネルからフリー編集へ候補を送る（クイック投稿＋フリータブ用） */
  speechToFreePosterRef?: MutableRefObject<((text: string) => void) | undefined>;
  /** クイック投稿パネル: 送信中フラグを親へ通知（Pane 切替ガード用） */
  onSendingChange?: (sending: boolean) => void;
  /** 共有スペース上の「わたし」タブ表示時など、shell と異なる投稿先 */
  postTargetOverride?: { spaceId: string; paneId: string } | null;
};

export const PostScreen = ({
  bubbleOnly = false,
  panelMode,
  initialPosition,
  onClose,
  initialMessage,
  speechEditMode,
  speechEditOriginal,
  onSaveSpeechDraft,
  speechToFreePosterRef,
  onSendingChange,
  postTargetOverride = null,
  typeBMode = null,
}: Props) => {
  const isTypeBMode = typeBMode != null;
  const [selectedEmotion, setSelectedEmotion] = useState<EmotionKey | null>(null);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(sending);
  sendingRef.current = sending;

  useEffect(() => {
    onSendingChange?.(sending);
  }, [sending, onSendingChange]);

  useEffect(() => {
    if (!isTypeBMode || typeBMode == null) return;
    setMessage(typeBMode.draftMessage);
  }, [isTypeBMode, typeBMode]);

  useEffect(() => {
    if (!isTypeBMode || !typeBMode) return;
    onSendingChange?.(typeBMode.submitting);
  }, [isTypeBMode, typeBMode, onSendingChange]);

  useEffect(() => {
    return () => {
      onSendingChange?.(false);
    };
  }, [onSendingChange]);
  const [poyonActive, setPoyonActive] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [greeting, setGreeting] = useState('');

  // F01: 吹き出し色（テーマ + スウォッチ）。前回投稿の選択をローカルから復元
  const [selectedPaletteId, setSelectedPaletteId] = useState<BubblePaletteId>(
    () => loadPostBubbleColorDraft().paletteId
  );
  const [selectedColor, setSelectedColor] = useState<string | null>(() => loadPostBubbleColorDraft().color);
  const activeColors = useMemo(() => getBubblePalette(selectedPaletteId).colors, [selectedPaletteId]);

  const selectPalette = (id: BubblePaletteId) => {
    setSelectedPaletteId(id);
    const nextColors = getBubblePalette(id).colors;
    setSelectedColor((c) => (c != null && nextColors.includes(c) ? c : null));
  };

  // B02: 吹き出し形状
  const [selectedShape, setSelectedShape] = useState<string | null>(null);

  // F09: ハッシュタグ
  const [hashtagInput, setHashtagInput] = useState('');
  const [hashtags, setHashtags] = useState<string[]>([]);
  const [selectedPresetTags, setSelectedPresetTags] = useState<string[]>([]);

  // F10: 画像投稿
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const messageTextareaRef = useRef<HTMLTextAreaElement>(null);
  const colorPaletteRef = useRef<HTMLDivElement>(null);
  const bubbleColorLabelId = useId();

  // F08: お絵描きモーダル
  const [showDrawingModal, setShowDrawingModal] = useState(false);
  // F10: カメラ撮影前の端末保存注意
  const [showCameraCaptureNotice, setShowCameraCaptureNotice] = useState(false);

  // numberPost: 数値投稿
  const [numberInput, setNumberInput] = useState('');

  const [submitAttempted, setSubmitAttempted] = useState(false);
  const messageSectionRef = useRef<HTMLDivElement>(null);
  const emotionSectionRef = useRef<HTMLDivElement>(null);
  const tagsSectionRef = useRef<HTMLDivElement>(null);
  const photoSectionRef = useRef<HTMLDivElement>(null);
  const numberSectionRef = useRef<HTMLDivElement>(null);

  // 連続投稿モード
  const [continuousPost, setContinuousPost] = useState(() => !bubbleOnly && loadContinuousPost());
  // await 後も最新のチェック状態で閉じる／遷移を判定する（画像アップロード待ち中に ON にした場合など）
  const continuousPostRef = useRef(continuousPost);
  continuousPostRef.current = continuousPost;

  /** Web Serial（Arduino テスト）接続 UI */
  const [serialUi, setSerialUi] = useState<'idle' | 'connecting' | 'connected'>('idle');
  const serialAbortRef = useRef<AbortController | null>(null);
  const serialPostLockRef = useRef(false);
  const submitFromArduinoRef = useRef<() => void>(() => {});

  // 位置選択グリッド（null = 未選択 = ランダム配置）
  const [selectedArea, setSelectedArea] = useState<number | null>(null);

  /** 吹き出し / フリー（post_kind canvas） */
  const [postTab, setPostTab] = useState<'bubble' | 'canvas'>('bubble');
  const canvasEditorRef = useRef<CanvasPostEditorHandle>(null);
  const pendingSpeechToFreeRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (postTab !== 'canvas') return;
    const pending = pendingSpeechToFreeRef.current;
    if (!pending) return;
    pendingSpeechToFreeRef.current = null;
    canvasEditorRef.current?.appendSpeechText(pending);
  }, [postTab]);

  useEffect(() => {
    if (!speechToFreePosterRef) return;
    speechToFreePosterRef.current = (text: string) => {
      const t = text.trim();
      if (!t) return;
      setPostTab((cur) => {
        if (cur !== 'canvas') {
          pendingSpeechToFreeRef.current = text;
          return 'canvas';
        }
        queueMicrotask(() => canvasEditorRef.current?.appendSpeechText(text));
        return cur;
      });
    };
    return () => {
      speechToFreePosterRef.current = undefined;
    };
  }, [speechToFreePosterRef]);

  useEffect(() => {
    const onPostFailure = (event: Event) => {
      const detail = (event as CustomEvent<PostFailureDetail>).detail;
      if (detail?.message) {
        setToast({ message: formatPostFailureForDisplay(detail), type: 'error' });
      }
    };
    window.addEventListener(POST_FAILURE_EVENT, onPostFailure);
    return () => window.removeEventListener(POST_FAILURE_EVENT, onPostFailure);
  }, []);

  const { state, addHossii, getActiveSpace } = useHossiiStore();
  const { activePaneId, activePane, panes, isLoading: panesLoading } = useSpacePane();
  const effectivePostPaneId = postTargetOverride?.paneId ?? activePaneId;
  const effectivePane = useMemo(() => {
    if (postTargetOverride?.paneId) {
      return panes.find((pane) => pane.id === postTargetOverride.paneId) ?? activePane;
    }
    return activePane;
  }, [postTargetOverride, panes, activePane]);
  const canPost = !panesLoading && effectivePostPaneId != null;
  const { prefs: { showHossii } } = useDisplayPrefs();
  const { navigate } = useRouter();
  const { currentUser } = useAuth();
  const { flags: featureFlags } = useFeatureFlags(state.activeSpaceId ?? undefined);

  // スペース設定の読み込み
  const [spaceSettings, setSpaceSettings] = useState<SpaceSettings | null>(null);
  const pf = useMemo(
    () => resolvePanePostFields(effectivePane, spaceSettings),
    [effectivePane, spaceSettings],
  );
  const showBubbleShape = pf.bubbleShape.enabled && featureFlags.bubble_shapes_extended;
  const positionSelectorEnabled = useMemo(
    () => resolvePanePositionMode(activePane, spaceSettings) === 'selector',
    [activePane, spaceSettings],
  );

  useEffect(() => {
    if (!positionSelectorEnabled) {
      setSelectedArea(null);
    }
  }, [positionSelectorEnabled]);

  useEffect(() => {
    if (speechEditMode) setPostTab('bubble');
  }, [speechEditMode]);

  useEffect(() => {
    setSelectedArea(null);
  }, [state.activeSpaceId]);

  const settingsSpaceId = postTargetOverride?.spaceId ?? state.activeSpaceId;

  const loadSettingsForPost = useCallback(() => {
    const activeSpace = postTargetOverride
      ? state.spaces.find((s) => s.id === postTargetOverride.spaceId) ?? getActiveSpace()
      : getActiveSpace();
    if (activeSpace) {
      const settings = loadSpaceSettings(activeSpace.id, activeSpace.name);
      setSpaceSettings(settings);
    }
  }, [getActiveSpace, postTargetOverride, state.spaces]);

  useEffect(() => {
    loadSettingsForPost();
  }, [loadSettingsForPost]);

  // 設定画面の保存・タブ復帰時に最新設定を再読み込み
  useEffect(() => {
    const handleFocus = () => loadSettingsForPost();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') loadSettingsForPost();
    };
    const handleSettingsUpdated = (event: Event) => {
      const detail = (event as CustomEvent<SpaceSettingsUpdatedDetail>).detail;
      if (!detail?.spaceId || detail.spaceId === settingsSpaceId) {
        loadSettingsForPost();
      }
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener(SPACE_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener(SPACE_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
    };
  }, [loadSettingsForPost, settingsSpaceId]);

  const submitAddHossii = useCallback(
    (input: AddHossiiInput) =>
      addHossii(
        applyPostTargetToInput(
          input,
          postTargetOverride
            ? { spaceId: postTargetOverride.spaceId, paneId: postTargetOverride.paneId }
            : null,
        ),
      ),
    [addHossii, postTargetOverride],
  );

  // activeSpace から quickEmotions を取得（毎回取得、固定配列NG）
  const quickEmotions = useMemo(() => {
    const activeSpace = getActiveSpace();
    return activeSpace?.quickEmotions ?? DEFAULT_QUICK_EMOTIONS;
  }, [getActiveSpace]);

  // activeSpace からプリセットタグを取得（state から直接読み取り）
  const presetTags =
    state.spaces.find((s) => s.id === settingsSpaceId)?.presetTags ?? [];

  const canvasPosition = useMemo(() => {
    if (panelMode && initialPosition) return initialPosition;
    const positionGridActive = !panelMode && positionSelectorEnabled;
    if (positionGridActive && selectedArea !== null) return areaToPosition(selectedArea);
    return null;
  }, [panelMode, initialPosition, positionSelectorEnabled, selectedArea]);

  /** 音声候補の編集モードでは吹き出しのみ（タブ非表示） */
  const showPostModeTabs = !bubbleOnly && !speechEditMode;

  const setToastStable = useCallback(
    (t: ToastState) => {
      setToast(t);
    },
    [],
  );

  // quickEmotions からボタンデータを生成
  const emotionButtons = useMemo(() => {
    return quickEmotions.map((key) => ({
      key,
      emoji: EMOJI_BY_EMOTION[key],
      label: EMOTION_LABELS[key],
    }));
  }, [quickEmotions]);

  const isMessageSatisfied =
    !pf.message.enabled || !pf.message.required || message.trim() !== '';
  const isEmotionSatisfied =
    !pf.emotion.enabled || !pf.emotion.required || selectedEmotion !== null;
  const isTagsSatisfied = isTagsFieldSatisfied(
    pf.tags,
    hashtags,
    selectedPresetTags,
    hashtagInput,
  );
  const isPhotoSatisfied =
    !pf.photo.enabled || !pf.photo.required || imagePreview !== null;
  const isNumberSatisfied =
    !pf.numberPost.enabled || !pf.numberPost.required || numberInput.trim() !== '';

  const allRequiredSatisfied =
    isMessageSatisfied &&
    isEmotionSatisfied &&
    isTagsSatisfied &&
    isPhotoSatisfied &&
    isNumberSatisfied;

  const hasAnyInput = useMemo(() => {
    if (pf.emotion.enabled && selectedEmotion) return true;
    if (pf.message.enabled && message.trim()) return true;
    if (pf.photo.enabled && imagePreview) return true;
    if (pf.numberPost.enabled && numberInput.trim()) return true;
    if (pf.tags.enabled && hasCommittedTags(hashtags, selectedPresetTags, hashtagInput)) return true;
    return false;
  }, [
    pf,
    selectedEmotion,
    message,
    imagePreview,
    numberInput,
    hashtags,
    selectedPresetTags,
    hashtagInput,
  ]);

  const canSubmit = allRequiredSatisfied && hasAnyInput && !sending && canPost;

  const scrollToFirstFieldError = useCallback(() => {
    const checks: [boolean, RefObject<HTMLDivElement | null>][] = [
      [!isMessageSatisfied && pf.message.enabled, messageSectionRef],
      [!isEmotionSatisfied && pf.emotion.enabled, emotionSectionRef],
      [!isTagsSatisfied && pf.tags.enabled, tagsSectionRef],
      [!isPhotoSatisfied && pf.photo.enabled, photoSectionRef],
      [!isNumberSatisfied && pf.numberPost.enabled, numberSectionRef],
    ];
    for (const [failed, ref] of checks) {
      if (failed && ref.current) {
        ref.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        break;
      }
    }
  }, [
    isMessageSatisfied,
    isEmotionSatisfied,
    isTagsSatisfied,
    isPhotoSatisfied,
    isNumberSatisfied,
    pf,
  ]);

  // 初回マウント時にランダムセリフを設定
  useEffect(() => {
    shuffleGreeting();
  }, []);

  // 音声候補から「編集」で開いたときメッセージを反映
  useEffect(() => {
    if (initialMessage !== undefined && initialMessage !== null) {
      setMessage(initialMessage);
    }
  }, [initialMessage]);

  // Toast自動消去
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  // 投稿画面表示時はメッセージ欄にフォーカス（フルスクリーン・パネル共通。コメント無効時は textarea 非表示のためスキップ）
  useEffect(() => {
    if (!pf.message.enabled) return;
    const id = requestAnimationFrame(() => {
      messageTextareaRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [pf.message.enabled]);

  const requestClosePanel = useCallback(() => {
    if (sendingRef.current || (isTypeBMode && typeBMode?.closeDisabled)) return;
    if (!onClose) return;
    onClose();
  }, [isTypeBMode, typeBMode, onClose]);

  // パネル: Esc で閉じる（お絵描きモーダル優先）
  useEffect(() => {
    if (!panelMode || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showDrawingModal) return;
      e.preventDefault();
      requestClosePanel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [panelMode, onClose, showDrawingModal, requestClosePanel]);

  const shuffleGreeting = () => {
    const index = Math.floor(Math.random() * GREETING_POOL.length);
    setGreeting(GREETING_POOL[index]);
  };

  const handleEmotionClick = (key: EmotionKey) => {
    setSelectedEmotion(selectedEmotion === key ? null : key);
  };

  // F08: お絵描き完了
  const handleDrawingComplete = (file: File) => {
    setImageFile(file);
    const reader = new FileReader();
    reader.onloadend = () => {
      setImagePreview(reader.result as string);
    };
    reader.readAsDataURL(file);
    setShowDrawingModal(false);
  };

  // F10: 画像選択（ギャラリー / カメラ共通）
  // 撮影画像は Safari 制限により端末アルバムへ自動保存されない（撮影前に注意モーダルで案内）
  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setToast({ message: '画像ファイルを選択してね', type: 'error' });
      e.target.value = '';
      return;
    }

    setImageFile(file);
    const reader = new FileReader();
    reader.onloadend = () => {
      setImagePreview(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const openCameraInput = () => {
    cameraInputRef.current?.click();
  };

  const handleCameraButtonClick = () => {
    if (isCameraCaptureNoticeDismissed()) {
      openCameraInput();
      return;
    }
    setShowCameraCaptureNotice(true);
  };

  const handleCameraNoticeAcknowledge = () => {
    setShowCameraCaptureNotice(false);
    // iOS は同一ユーザー操作内で input.click() する必要がある
    openCameraInput();
  };

  const handleCameraNoticeDismissForever = () => {
    dismissCameraCaptureNotice();
    setShowCameraCaptureNotice(false);
    openCameraInput();
  };

  const handleImageRemove = () => {
    setImagePreview(null);
    setImageFile(null);
    if (galleryInputRef.current) galleryInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  };

  // F09: ハッシュタグ追加
  const handleHashtagKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // IME 変換中（日本語入力の途中）は無視する
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === '　') {
      e.preventDefault();
      addHashtagFromInput();
    }
  };

  const addHashtagFromInput = () => {
    const raw = normalizeTagInput(hashtagInput);
    if (!raw) return;
    if (!hashtags.includes(raw)) {
      setHashtags((prev) => [...prev, raw]);
    }
    setHashtagInput('');
  };

  const removeHashtag = (tag: string) => {
    setHashtags((prev) => prev.filter((t) => t !== tag));
  };

  // プリセットタグのトグル（# 付き文字列を # なしで管理）
  const togglePresetTag = (tagWithHash: string) => {
    const raw = tagWithHash.replace(/^#/, '');
    setSelectedPresetTags((prev) =>
      prev.includes(raw) ? prev.filter((t) => t !== raw) : [...prev, raw]
    );
  };

  /** 吹き出し投稿: 下書き色の保存 → addHossii → スタンプ・トースト（「気持ちを置く」と同じ核） */
  const submitBubbleHossii = useCallback(
    async (input: AddHossiiInput) => {
      savePostBubbleColorDraft(selectedPaletteId, selectedColor);
      const accepted = await submitAddHossii(input);
      if (!accepted) return false;

      if (!currentUser) {
        setToast({ message: '気持ちを置いたよ！', type: 'success' });
        return true;
      }

      const newStampCount = addStamp(currentUser.uid);
      upsertStampCount(currentUser.uid, newStampCount);
      const isNewCard = newStampCount % 20 === 0;

      if (isNewCard) {
        setToast({ message: '🎉 スタンプカードが完成したよ！', type: 'success' });
      } else {
        const on = continuousPostRef.current;
        const suffix = on ? ' 続けてどうぞ ⭐ スタンプ+1' : '〜！⭐ スタンプ+1';
        let toastMsg = `置いたよ${suffix}`;
        if (input.emotion) {
          const emoji = EMOJI_BY_EMOTION[input.emotion];
          const label = EMOTION_LABELS[input.emotion];
          toastMsg = `${emoji} ${label} を置いたよ！${on ? '続けてどうぞ ' : ''}⭐ スタンプ+1`;
        }
        setToast({ message: toastMsg, type: 'success' });
      }
      return true;
    },
    [selectedPaletteId, selectedColor, submitAddHossii, currentUser],
  );

  useEffect(() => {
    submitFromArduinoRef.current = async () => {
      if (sendingRef.current) return;
      setSending(true);
      try {
        const parsedTags = parseHashtags('こんにちは');
        await submitBubbleHossii({
          message: 'こんにちは',
          emotion: undefined,
          bubbleColor: selectedColor ?? undefined,
          bubbleShapePng: selectedShape ?? undefined,
          hashtags: parsedTags.length > 0 ? parsedTags : undefined,
          tags: undefined,
          imageUrl: undefined,
          numberValue: undefined,
          positionX: canvasPosition?.x,
          positionY: canvasPosition?.y,
          isPositionFixed: !!canvasPosition,
        });
      } catch {
        setToast({ message: '送信を確認できませんでした。スペースを確認してね。', type: 'error' });
      } finally {
        setSending(false);
      }
    };
  }, [submitBubbleHossii, selectedColor, selectedShape, canvasPosition]);

  const handleSerialConnect = useCallback(async () => {
    if (!isWebSerialSupported()) return;
    setSerialUi('connecting');
    try {
      const port = await requestAndOpenSerialPort({ baudRate: 9600 });
      const ac = new AbortController();
      serialAbortRef.current = ac;
      setSerialUi('connected');

      const onLine = (line: string) => {
        if (messageForSerialLine(line) == null) return;
        if (serialPostLockRef.current || sendingRef.current) return;
        serialPostLockRef.current = true;
        try {
          submitFromArduinoRef.current();
        } finally {
          serialPostLockRef.current = false;
        }
      };

      void (async () => {
        try {
          await readSerialLinesFromPort(port, ac.signal, onLine);
        } catch (err) {
          console.error(err);
        } finally {
          try {
            await port.close();
          } catch {
            // ignore
          }
          serialAbortRef.current = null;
          setSerialUi('idle');
        }
      })();
    } catch (e) {
      console.error(e);
      serialAbortRef.current = null;
      setSerialUi('idle');
    }
  }, []);

  const handleSerialDisconnect = useCallback(() => {
    serialAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    return () => {
      serialAbortRef.current?.abort();
    };
  }, []);

  const handleSubmit = async () => {
    if (sendingRef.current || !canPost) return;

    const pendingTag = normalizeTagInput(hashtagInput);
    const committedHashtags =
      pendingTag && !hashtags.includes(pendingTag) ? [...hashtags, pendingTag] : hashtags;

    if (!isTagsFieldSatisfied(pf.tags, committedHashtags, selectedPresetTags, '')) {
      setSubmitAttempted(true);
      requestAnimationFrame(() => scrollToFirstFieldError());
      return;
    }

    if (!allRequiredSatisfied) {
      setSubmitAttempted(true);
      return;
    }

    if (!hasAnyInput) {
      setToast({ message: '気持ち・メッセージ・写真・数値のいずれかを入力してね！', type: 'error' });
      return;
    }

    sendingRef.current = true;
    setSending(true);

    try {
      const parsedNumber = numberInput.trim() !== '' ? parseFloat(numberInput) : null;
      const hasNumber = parsedNumber != null && !isNaN(parsedNumber);

      // F09: メッセージ本文からもハッシュタグを抽出してマージ（自由入力のみ）
      const parsedFromMessage = parseHashtags(message);
      const allHashtags = [...new Set([...committedHashtags, ...parsedFromMessage])];

      // F10: 画像アップロード
      let imageUrl: string | undefined;
      if (imageFile) {
        const activeSpace = getActiveSpace();
        const spaceId = activeSpace?.id ?? 'default';
        const hossiiId = generateId();
        const uploaded = await uploadHossiiImage(spaceId, hossiiId, imageFile);
        if (uploaded) {
          imageUrl = uploaded;
        } else {
          // アップロード失敗: 画像のみ投稿なら中断、テキストがある場合は続行
          if (!selectedEmotion && !message.trim()) {
            setToast({ message: '画像のアップロードに失敗しました。もう一度試してね', type: 'error' });
            return;
          }
          setToast({ message: '画像のアップロードに失敗しました。テキストのみ投稿します', type: 'error' });
        }
      }

      const positionGridActive = !panelMode && positionSelectorEnabled;
      const areaPos =
        panelMode && initialPosition
          ? initialPosition
          : positionGridActive && selectedArea !== null
            ? areaToPosition(selectedArea)
            : null;

      const accepted = await submitBubbleHossii({
        message: message.trim(),
        emotion: selectedEmotion ?? undefined,
        bubbleColor: selectedColor ?? undefined,
        bubbleShapePng: selectedShape ?? undefined,
        hashtags: allHashtags.length > 0 ? allHashtags : undefined,
        tags: selectedPresetTags.length > 0 ? selectedPresetTags : undefined,
        imageUrl,
        numberValue: hasNumber ? parsedNumber! : undefined,
        positionX: areaPos?.x,
        positionY: areaPos?.y,
        isPositionFixed: !!areaPos,
      });

      // 失敗時は POST_FAILURE_EVENT が理由を表示する。入力とパネルを保つ。
      if (!accepted) return;

      // クリア（吹き出し色は前回どおり維持 — submitBubbleHossii 内で savePostBubbleColorDraft 済み）
      setSelectedEmotion(null);
      setMessage('');
      setSelectedShape(null);
      setHashtags([]);
      setHashtagInput('');
      setSelectedPresetTags([]);
      setNumberInput('');
      setSelectedArea(null);
      setSubmitAttempted(false);
      handleImageRemove();
      shuffleGreeting();

      if (panelMode) {
        if (!continuousPostRef.current) {
          // Toast を見せてから閉じる（即時クローズだと Toast が表示されない）
          setTimeout(() => onClose?.(), 700);
        } else if (pf.message.enabled) {
          requestAnimationFrame(() => messageTextareaRef.current?.focus());
        }
      } else if (!continuousPostRef.current) {
        setTimeout(() => {
          navigate('screen');
        }, 800);
      }
    } catch {
      setToast({ message: '送信を確認できませんでした。入力は残っています。', type: 'error' });
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const handleSubmitClick = () => {
    setSubmitAttempted(true);
    if (!allRequiredSatisfied) {
      requestAnimationFrame(() => scrollToFirstFieldError());
      return;
    }
    if (!hasAnyInput) {
      setToast({ message: '気持ち・メッセージ・写真・数値のいずれかを入力してね！', type: 'error' });
      return;
    }
    setPoyonActive(true);
    handleSubmit();
  };

  /** テキストエリア内: ⌘/Ctrl+Enter で投稿（改行は Enter のみ） */
  const handleMessageKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!sending && hasAnyInput) handleSubmitClick();
    }
  };

  /** 吹き出し色パレット: Tab で各スウォッチへ移動したあと、矢印/Home/End で隣へフォーカス移動 */
  const handleColorPaletteKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = e.target;
    if (!(el instanceof HTMLButtonElement)) return;
    const root = colorPaletteRef.current;
    if (!root?.contains(el)) return;
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('button[type="button"]'));
    const i = buttons.indexOf(el);
    if (i < 0) return;
    let next = i;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      next = Math.min(i + 1, buttons.length - 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      next = Math.max(i - 1, 0);
    } else if (e.key === 'Home') {
      e.preventDefault();
      next = 0;
    } else if (e.key === 'End') {
      e.preventDefault();
      next = buttons.length - 1;
    } else {
      return;
    }
    if (next !== i) buttons[next]?.focus();
  };

  const handleSaveSpeechDraftClick = () => {
    if (!onSaveSpeechDraft || speechEditOriginal === undefined) return;
    onSaveSpeechDraft(speechEditOriginal, message.trim());
    setToast({ message: '候補テキストを更新したよ', type: 'success' });
  };

  const handleTypeBSubmitClick = () => {
    if (!typeBMode || typeBMode.submitting) return;
    const trimmed = message.trim();
    if (!trimmed) {
      setToast({ message: 'メッセージを入力してください', type: 'error' });
      return;
    }
    typeBMode.onSubmit();
  };

  const handleTypeBMessageChange = (value: string) => {
    setMessage(value);
    typeBMode?.onDraftChange(value);
  };

  const handleTypeBMessageKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!typeBMode?.submitting && message.trim()) handleTypeBSubmitClick();
    }
  };

  return (
    <div className={`${styles.container}${panelMode ? ` ${styles.panelContainer}` : ''}`}>
      {/* パネルモード: 閉じるボタン */}
      {panelMode && (
        <div className={styles.panelCloseBar}>
          <button
            type="button"
            onClick={requestClosePanel}
            className={styles.panelCloseButton}
            disabled={sending || (isTypeBMode && !!typeBMode?.closeDisabled)}
            onPointerDown={(e) => e.stopPropagation()}
          >
            ✕ 閉じる
          </button>
        </div>
      )}

      {/* 右上メニュー（パネルモード時は非表示） */}
      {!panelMode && <TopRightMenu />}

      {/* ヘッダー：Hossii（showHossii時のみ・パネルモード時は非表示） */}
      {showHossii && !panelMode && (
        <header className={styles.header}>
          <HossiiMini onClick={shuffleGreeting} />
          <div className={styles.greetingArea}>
            <div className={styles.greeting}>{greeting}</div>
          </div>
        </header>
      )}

      {/* メインコンテンツ */}
      <main
        className={panelMode ? styles.panelMain : styles.main}
        aria-busy={sending}
        inert={sending}
        data-panel-scroll={panelMode ? true : undefined}
        data-bubble-only={bubbleOnly || undefined}
      >
        <h2 className={styles.title}>{isTypeBMode ? typeBMode!.prompt : '気持ちを置く 🌸'}</h2>

        {isTypeBMode && typeBMode ? (
          <div className={panelMode ? styles.panelSection : styles.section} data-type-b-post-form>
            {typeBMode.errorMessage ? (
              <div className={styles.typeBErrorBanner} data-type-b-error role="alert">
                <p>{typeBMode.errorMessage}</p>
                <button
                  type="button"
                  className={styles.typeBRetryButton}
                  onClick={typeBMode.onRetry}
                  disabled={typeBMode.submitting}
                >
                  もう一度試す
                </button>
              </div>
            ) : null}
            <PostFieldLabel label="メッセージ" required />
            <textarea
              ref={messageTextareaRef}
              value={message}
              onChange={(e) => handleTypeBMessageChange(e.target.value)}
              onKeyDown={handleTypeBMessageKeyDown}
              placeholder="なんでも書いてね…"
              className={styles.textarea}
              rows={4}
              maxLength={200}
              disabled={typeBMode.submitting}
              data-type-b-message-input
            />
            <button
              type="button"
              onClick={handleTypeBSubmitClick}
              disabled={typeBMode.submitting || !message.trim()}
              className={styles.submitButton}
              data-type-b-submit
            >
              {typeBMode.submitting ? '送信中...' : 'つなげて置く'}
            </button>
          </div>
        ) : (
          <>
        {!bubbleOnly && isWebSerialSupported() && (
          <div className={styles.serialTestRow}>
            <span className={styles.serialTestLabel}>Arduino（テスト）</span>
            {serialUi === 'connected' ? (
              <button
                type="button"
                className={styles.serialButton}
                onClick={handleSerialDisconnect}
              >
                切断
              </button>
            ) : (
              <button
                type="button"
                className={styles.serialButton}
                onClick={() => void handleSerialConnect()}
                disabled={serialUi === 'connecting'}
              >
                接続
              </button>
            )}
            <span className={styles.serialStatus} aria-live="polite">
              {serialUi === 'idle' && '未接続'}
              {serialUi === 'connecting' && '接続中'}
              {serialUi === 'connected' && '接続済み'}
            </span>
          </div>
        )}

        {showPostModeTabs && (
          <div className={styles.postModeTabs} role="tablist" aria-label="吹き出しかフリー投稿か">
            <button
              type="button"
              role="tab"
              aria-selected={postTab === 'bubble'}
              className={`${styles.postModeTab} ${postTab === 'bubble' ? styles.postModeTabActive : ''}`}
              onClick={() => setPostTab('bubble')}
            >
              吹き出し
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={postTab === 'canvas'}
              className={`${styles.postModeTab} ${postTab === 'canvas' ? styles.postModeTabActive : ''}`}
              onClick={() => setPostTab('canvas')}
            >
              フリー
            </button>
          </div>
        )}

        {/* 全ての機能が無効の場合の警告（フリータブでは非表示） */}
        {spaceSettings && allPostFieldsDisabled(pf) && postTab === 'bubble' && (
          <div className={styles.disabledNotice}>
            このスペースでは投稿機能が無効になっています。
            スペース管理画面で設定を変更してください。
          </div>
        )}

        {/* 位置選択グリッド（吹き出し・フリー共通） */}
        {!panelMode && positionSelectorEnabled && (
          <div className={styles.section}>
            <div className={styles.label}>置く場所（任意）</div>
            <div className={styles.areaGrid}>
              {AREA_LABELS.map((label, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setSelectedArea(selectedArea === idx ? null : idx)}
                  className={`${styles.areaCell} ${selectedArea === idx ? styles.areaCellSelected : ''}`}
                  aria-label={label}
                  title={label}
                >
                  <span className={styles.areaCellLabel}>{label}</span>
                </button>
              ))}
            </div>
            <div className={styles.areaHint}>
              {selectedArea !== null
                ? `選択中: ${AREA_LABELS[selectedArea]}`
                : 'スペース全体にランダム配置'}
            </div>
          </div>
        )}

        {postTab === 'canvas' && showPostModeTabs ? (
          <div className={panelMode ? styles.panelSection : styles.section}>
            <CanvasPostEditor
              ref={canvasEditorRef}
              spaceId={getActiveSpace()?.id ?? 'default'}
              addHossii={submitAddHossii}
              onSendingChange={setSending}
              panelMode={!!panelMode}
              onClose={onClose}
              onGoToSpace={() => navigate('screen')}
              position={canvasPosition}
              onToast={setToastStable}
              continuousPost={continuousPost}
            />
          </div>
        ) : (
          <>
        {/* メッセージ入力 */}
        {pf.message.enabled && (
          <div
            ref={messageSectionRef}
            className={`${panelMode ? styles.panelSection : styles.section}${
              submitAttempted && !isMessageSatisfied ? ` ${styles.fieldError}` : ''
            }`}
          >
            <PostFieldLabel label="メッセージ" required={pf.message.required} />
            <textarea
              ref={messageTextareaRef}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={handleMessageKeyDown}
              placeholder="なんでも書いてね…"
              className={styles.textarea}
              maxLength={200}
              title={panelMode ? '⌘+Enter（Windows は Ctrl+Enter）で投稿' : undefined}
            />
            {submitAttempted && !isMessageSatisfied && (
              <p className={styles.fieldErrorText}>メッセージを入力してください</p>
            )}
          </div>
        )}

        {/* クイック感情バー */}
        {pf.emotion.enabled && (
          <div
            ref={emotionSectionRef}
            className={`${panelMode ? styles.panelSection : styles.section}${
              submitAttempted && !isEmotionSatisfied ? ` ${styles.fieldError}` : ''
            }`}
          >
            <PostFieldLabel label="気持ちをつける" required={pf.emotion.required} />
            <div className={styles.emotionBar}>
              {emotionButtons.map((btn) => (
                <button
                  key={btn.key}
                  type="button"
                  onClick={() => handleEmotionClick(btn.key)}
                  className={`${styles.emotionChip} ${
                    selectedEmotion === btn.key ? styles.emotionChipSelected : ''
                  }`}
                  title={btn.label}
                >
                  <span className={styles.emotionChipEmoji}>{btn.emoji}</span>
                </button>
              ))}
            </div>
            {selectedEmotion && (
              <div className={styles.selectedEmotionHint}>
                {EMOJI_BY_EMOTION[selectedEmotion]} {EMOTION_LABELS[selectedEmotion]}
              </div>
            )}
            {submitAttempted && !isEmotionSatisfied && (
              <p className={styles.fieldErrorText}>気持ちを選択してください</p>
            )}
          </div>
        )}

        {/* F01: 吹き出し色選択（4テーマ + デフォルト + 各8色）。フォーカス順はテーマ4→デフォルト→8色 */}
        {pf.bubbleColor.enabled && (
        <div className={panelMode ? styles.panelSection : styles.section}>
          <PostFieldLabel
            label="吹き出しの色"
            required={pf.bubbleColor.required}
            id={bubbleColorLabelId}
          />
          <div
            ref={colorPaletteRef}
            className={styles.colorPaletteToolbar}
            role="toolbar"
            aria-labelledby={bubbleColorLabelId}
            onKeyDown={handleColorPaletteKeyDown}
          >
            <div className={styles.paletteThemeRow} role="group" aria-label="色のテーマ">
              {BUBBLE_COLOR_PALETTES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`${styles.paletteThemeButton} ${
                    selectedPaletteId === p.id ? styles.paletteThemeButtonSelected : ''
                  }`}
                  style={{
                    background: `linear-gradient(135deg, ${p.previewStops[0]}, ${p.previewStops[1]}, ${p.previewStops[2]})`,
                  }}
                  onClick={() => selectPalette(p.id)}
                  title={p.label}
                  aria-label={`テーマ: ${p.label}`}
                  aria-pressed={selectedPaletteId === p.id}
                />
              ))}
            </div>
            <div className={styles.colorPaletteSwatchRow}>
              <button
                type="button"
                className={`${styles.colorSwatch} ${selectedColor === null ? styles.colorSwatchSelected : ''}`}
                style={{ background: 'linear-gradient(135deg, #a855f7, #ec4899)' }}
                onClick={() => setSelectedColor(null)}
                title="デフォルト"
                aria-label="デフォルト色"
                aria-pressed={selectedColor === null}
              />
              {activeColors.map((color) => (
                <button
                  key={`${selectedPaletteId}-${color}`}
                  type="button"
                  className={`${styles.colorSwatch} ${selectedColor === color ? styles.colorSwatchSelected : ''}`}
                  style={{ backgroundColor: color }}
                  onClick={() => setSelectedColor(selectedColor === color ? null : color)}
                  title={color}
                  aria-label={`色 ${color}`}
                  aria-pressed={selectedColor === color}
                />
              ))}
            </div>
          </div>
        </div>
        )}

        {/* B02: 吹き出し形状選択 */}
        {showBubbleShape && (
          <div className={panelMode ? styles.panelSection : styles.section}>
            <PostFieldLabel label="吹き出しの形" required={pf.bubbleShape.required} />
            <div className={styles.shapePicker}>
              <button
                type="button"
                className={`${styles.shapeThumb} ${selectedShape === null ? styles.shapeThumbSelected : ''}`}
                onClick={() => setSelectedShape(null)}
                title="デフォルト"
                aria-label="デフォルト形状"
              >
                <span className={styles.shapeThumbDefault}>なし</span>
              </button>
              {BUBBLE_SHAPE_PRESETS.map((shape) => (
                <button
                  key={shape.path}
                  type="button"
                  className={`${styles.shapeThumb} ${selectedShape === shape.path ? styles.shapeThumbSelected : ''}`}
                  onClick={() => setSelectedShape(selectedShape === shape.path ? null : shape.path)}
                  title={shape.label}
                  aria-label={`形状: ${shape.label}`}
                >
                  <img src={shape.path} alt={shape.label} className={styles.shapeThumbImg} />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* F09: ハッシュタグ */}
        {pf.tags.enabled && (
        <div
          ref={tagsSectionRef}
          className={`${panelMode ? styles.panelSection : styles.section}${
            submitAttempted && !isTagsSatisfied ? ` ${styles.fieldError}` : ''
          }`}
        >
          <PostFieldLabel label="ハッシュタグ" required={pf.tags.required} />

          {/* プリセットタグ（スペースに登録されている場合のみ表示） */}
          {presetTags.length > 0 && (
            <div className={styles.presetTagsRow}>
              {presetTags.map((tag) => {
                const raw = tag.replace(/^#/, '');
                const isSelected = selectedPresetTags.includes(raw);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => togglePresetTag(tag)}
                    className={`${styles.presetTagChip} ${isSelected ? styles.presetTagChipSelected : ''}`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          )}

          <div className={styles.hashtagInputRow}>
            <span className={styles.hashtagPrefix}>#</span>
            <input
              type="text"
              value={hashtagInput}
              onChange={(e) => setHashtagInput(e.target.value)}
              onKeyDown={handleHashtagKeyDown}
              onBlur={addHashtagFromInput}
              placeholder="タグを入力してEnter"
              className={styles.hashtagInput}
              maxLength={30}
            />
          </div>
          {hashtags.length > 0 && (
            <div className={styles.hashtagChips}>
              {hashtags.map((tag) => (
                <span key={tag} className={styles.hashtagChip}>
                  #{tag}
                  <button
                    type="button"
                    onClick={() => removeHashtag(tag)}
                    className={styles.hashtagRemove}
                    aria-label={`${tag} を削除`}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          {submitAttempted && !isTagsSatisfied && (
            <p className={styles.fieldErrorText}>タグを1つ以上選択または入力してください</p>
          )}
        </div>
        )}

        {/* numberPost: 数値入力 */}
        {pf.numberPost.enabled && (
          <div
            ref={numberSectionRef}
            className={`${panelMode ? styles.panelSection : styles.section}${
              submitAttempted && !isNumberSatisfied ? ` ${styles.fieldError}` : ''
            }`}
          >
            <PostFieldLabel label="数値" required={pf.numberPost.required} />
            <input
              type="number"
              value={numberInput}
              onChange={(e) => setNumberInput(e.target.value)}
              placeholder="例: 36.5"
              className={styles.numberInput}
              step="any"
            />
            {submitAttempted && !isNumberSatisfied && (
              <p className={styles.fieldErrorText}>数値を入力してください</p>
            )}
          </div>
        )}

        {/* F10: 写真添付 / F08: お絵描き */}
        {pf.photo.enabled && (
          <div
            ref={photoSectionRef}
            className={`${panelMode ? styles.panelSection : styles.section}${
              submitAttempted && !isPhotoSatisfied ? ` ${styles.fieldError}` : ''
            }`}
          >
            <PostFieldLabel label="写真 / お絵描き" required={pf.photo.required} />
            {imagePreview ? (
              <div className={styles.imagePreviewContainer}>
                <img
                  src={imagePreview}
                  alt="Preview"
                  className={styles.imagePreview}
                />
                <button
                  type="button"
                  onClick={handleImageRemove}
                  className={styles.imageRemoveButton}
                >
                  ×
                </button>
              </div>
            ) : (
              <div className={styles.mediaButtons}>
                <label className={styles.imageUploadArea}>
                  <span className={styles.imageUploadIcon}>🖼️</span>
                  <span className={styles.imageUploadText}>写真を添付</span>
                  <input
                    ref={galleryInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleImageSelect}
                    className={styles.imageInput}
                  />
                </label>
                <button
                  type="button"
                  className={styles.cameraButton}
                  onClick={handleCameraButtonClick}
                >
                  <span className={styles.imageUploadIcon}>📷</span>
                  <span className={styles.imageUploadText}>写真を撮る</span>
                </button>
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleImageSelect}
                  className={styles.imageInput}
                />
                <button
                  type="button"
                  className={styles.drawingButton}
                  onClick={() => setShowDrawingModal(true)}
                >
                  <span className={styles.imageUploadIcon}>✏️</span>
                  <span className={styles.imageUploadText}>お絵描き</span>
                </button>
              </div>
            )}
            {submitAttempted && !isPhotoSatisfied && (
              <p className={styles.fieldErrorText}>写真またはお絵描きを添付してください</p>
            )}
          </div>
        )}

        {/* 送信ボタン（音声候補編集時は 保存 + 気持ちを置く） */}
        {speechEditMode && panelMode ? (
          <div className={styles.speechEditActions}>
            <button
              type="button"
              onClick={handleSaveSpeechDraftClick}
              disabled={sending}
              className={styles.saveDraftButton}
            >
              保存
            </button>
            <button
              type="button"
              onClick={handleSubmitClick}
              onAnimationEnd={() => setPoyonActive(false)}
              disabled={sending || !hasAnyInput || !canPost}
              className={`${styles.submitButton} ${styles.submitButtonHalf}${poyonActive ? ` ${styles.submitButtonPoyon}` : ''}${!canSubmit && hasAnyInput ? ` ${styles.submitButtonInactive}` : ''}`}
              title="⌘+Enter（Windows は Ctrl+Enter）でも投稿できます"
            >
              {sending ? (
                '送信中...'
              ) : (
                <span className={styles.submitButtonInner}>
                  <span className={styles.submitButtonLabel}>気持ちを置く</span>
                  <span className={styles.submitShortcutSep} aria-hidden="true">
                    ·
                  </span>
                  <span className={styles.submitShortcutHint} aria-hidden="true">
                    ⌘/⌃↵
                  </span>
                </span>
              )}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleSubmitClick}
            onAnimationEnd={() => setPoyonActive(false)}
            disabled={sending || !hasAnyInput || !canPost}
            className={`${styles.submitButton}${poyonActive ? ` ${styles.submitButtonPoyon}` : ''}${!canSubmit && hasAnyInput ? ` ${styles.submitButtonInactive}` : ''}`}
            title="⌘+Enter（Windows は Ctrl+Enter）でも投稿できます"
          >
            {sending ? (
              '送信中...'
            ) : (
              <span className={styles.submitButtonInner}>
                <span className={styles.submitButtonLabel}>気持ちを置く</span>
                <span className={styles.submitShortcutSep} aria-hidden="true">
                  ·
                </span>
                <span className={styles.submitShortcutHint} aria-hidden="true">
                  ⌘/⌃↵
                </span>
              </span>
            )}
          </button>
        )}
          </>
        )}
          </>
        )}

        {/* 連続投稿チェックボックス（音声候補編集時は非表示） */}
        {!bubbleOnly && !isTypeBMode && !(speechEditMode && panelMode) && (
          <label className={styles.continuousPostLabel}>
            <input
              type="checkbox"
              checked={continuousPost}
              onChange={(e) => {
                const v = e.target.checked;
                continuousPostRef.current = v;
                setContinuousPost(v);
                saveContinuousPost(v);
              }}
              className={styles.continuousPostCheckbox}
            />
            連続で気持ちを置く
          </label>
        )}

        <PostPrivacyNotice />
      </main>

      {/* Toast */}
      {toast && (
        <div role={toast.type === 'error' ? 'alert' : 'status'} className={`${styles.toast} ${toast.type === 'success' ? styles.toastSuccess : styles.toastError}`}>
          {toast.message}
        </div>
      )}

      {/* F08: お絵描きモーダル */}
      {showDrawingModal && (
        <DrawingModal
          onComplete={handleDrawingComplete}
          onClose={() => setShowDrawingModal(false)}
        />
      )}
      {showCameraCaptureNotice && (
        <CameraCaptureNoticeModal
          onAcknowledge={handleCameraNoticeAcknowledge}
          onDismissForever={handleCameraNoticeDismissForever}
          onCancel={() => setShowCameraCaptureNotice(false)}
        />
      )}
    </div>
  );
};
