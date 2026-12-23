import { useEffect, useState } from 'react';
import type { Hossii } from '../../core/types';
import { renderHossiiText, EMOJI_BY_EMOTION } from '../../core/utils/render';
import { X } from 'lucide-react';
import { useHossiiStore } from '../../core/hooks/useHossiiStore';
import { useSpacePane } from '../../core/hooks/SpacePaneProvider';
import { fetchLikedIds, type LikeMutationResult } from '../../core/utils/likesApi';
import {
  LIKE_MUTATION_ERROR_MESSAGE,
  previewOptimisticLikeState,
} from '../../core/utils/likeMutationUi';
import { useAuth } from '../../core/contexts/useAuth';
import { resolvePostAuthorDisplay } from '../../core/utils/resolvePostAuthorDisplay';
import { resolvePostActionActor } from '../../core/utils/resolvePostActionActor';
import { PostedNameLabel } from '../common/PostedNameLabel';
import { OwnPostActions } from '../OwnPostActions/OwnPostActions';
import { OwnerOnlyBadge } from '../OwnPostActions/OwnerOnlyBadge';
import { defaultSpacePaneId } from '../../core/utils/spacePanesApi';
import styles from './PostDetailModal.module.css';

type Props = {
  hossii: Hossii;
  onClose: () => void;
  likesEnabled?: boolean;
  onLike?: (id: string) => Promise<LikeMutationResult>;
  readOnlyArchived?: boolean;
};

export const PostDetailModal = ({
  hossii,
  onClose,
  likesEnabled,
  onLike,
  readOnlyArchived = false,
}: Props) => {
  const { postAuthorDisplayNames, myAuthorshipIds, myAuthorshipIdsStatus } = useHossiiStore();
  const { visiblePanes, defaultPane } = useSpacePane();
  const { currentUser } = useAuth();
  const authorDisplay = resolvePostAuthorDisplay({
    postedName: hossii.authorName,
    currentName: postAuthorDisplayNames.get(hossii.id),
    isOwnPost: false,
  });
  const isOwnerOnly = hossii.visibility === 'owner_only';
  const actor = readOnlyArchived
    ? null
    : resolvePostActionActor({
        isAuthenticated: !!currentUser,
        isSuperAdmin: currentUser?.isSuperAdmin === true,
        myAuthorshipIds,
        myAuthorshipIdsStatus,
        hossiiId: hossii.id,
      });
  const canManage = actor !== null;
  const emoji = hossii.emotion ? EMOJI_BY_EMOTION[hossii.emotion] : null;
  const timestamp = hossii.createdAt.toLocaleString('ja-JP');
  const [localLikeCount, setLocalLikeCount] = useState(hossii.likeCount ?? 0);
  const [localLiked, setIsLiked] = useState(false);
  const [isBouncing, setIsBouncing] = useState(false);
  const [likePending, setLikePending] = useState(false);
  const isLiked = likePending ? localLiked : (hossii.likedByMe ?? localLiked);
  const [likeError, setLikeError] = useState<string | null>(null);
  const isLoggedIn = !!currentUser;

  useEffect(() => {
    setLocalLikeCount(hossii.likeCount ?? 0);
  }, [hossii.likeCount]);

  useEffect(() => {
    if (!currentUser?.uid || !likesEnabled) return;
    fetchLikedIds(currentUser.uid, [hossii.id]).then((ids) => {
      setIsLiked(ids.has(hossii.id));
    });
  }, [currentUser?.uid, hossii.id, likesEnabled]);

  // Handle Escape key
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [onClose]);

  const handleLikeClick = async () => {
    if (!onLike || likePending) return;
    const prevCount = localLikeCount;
    const prevLiked = isLiked;
    const preview = previewOptimisticLikeState({
      isLoggedIn: isLoggedIn || hossii.likedByMe !== undefined,
      wasLiked: isLiked,
      baseCount: localLikeCount,
    });
    setLocalLikeCount(preview.count);
    setIsLiked(preview.liked);
    setLikeError(null);
    setLikePending(true);
    try {
      const result = await onLike(hossii.id);
      setLocalLikeCount(result.likeCount);
      setIsLiked(result.liked);
      if (result.liked) {
        setIsBouncing(true);
        setTimeout(() => setIsBouncing(false), 400);
      }
    } catch {
      setLocalLikeCount(prevCount);
      setIsLiked(prevLiked);
      setLikeError(LIKE_MUTATION_ERROR_MESSAGE);
    } finally {
      setLikePending(false);
    }
  };

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <button className={styles.closeButton} onClick={onClose} aria-label="Close">
          <X size={24} />
        </button>

        <div className={styles.content}>
          {(isOwnerOnly || canManage) && (
            <div className={styles.ownerBar}>
              {isOwnerOnly ? <OwnerOnlyBadge /> : <span />}
              {canManage && actor && (
                <OwnPostActions
                  hossii={hossii}
                  actor={actor}
                  onDeleted={onClose}
                  visiblePanes={visiblePanes}
                  defaultPaneId={defaultPane?.id ?? defaultSpacePaneId(hossii.spaceId)}
                />
              )}
            </div>
          )}

          {authorDisplay.primaryName && (
            <div className={styles.author}>
              {authorDisplay.primaryName}
              <PostedNameLabel name={authorDisplay.postedNameLabel} />
            </div>
          )}

          <div className={styles.message}>{renderHossiiText(hossii)}</div>

          {hossii.contentEditedAt && (
            <span className={styles.editedMark}>編集済み</span>
          )}

          {hossii.imageUrl && (
            <img
              src={hossii.imageUrl}
              alt="投稿画像"
              className={styles.image}
            />
          )}

          {emoji && <div className={styles.emotion}>{emoji}</div>}

          <div className={styles.meta}>
            <span className={styles.time}>{timestamp}</span>
            {likesEnabled && (
              <span className={styles.likeButtonWrap}>
                <button
                  className={`${styles.likeButton} ${isLiked ? styles.likeButtonActive : ''} ${isBouncing ? styles.likeButtonBounce : ''}`}
                  onClick={handleLikeClick}
                  disabled={likePending}
                  aria-label="いいね"
                  aria-pressed={isLiked}
                >
                  <span className={styles.likeHeart}>{isLiked ? '❤️' : '🤍'}</span>
                  {localLikeCount > 0 && (
                    <span className={styles.likeCount}>{localLikeCount}</span>
                  )}
                </button>
                {likeError && (
                  <span className={styles.likeError} role="alert">
                    {likeError}
                  </span>
                )}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
