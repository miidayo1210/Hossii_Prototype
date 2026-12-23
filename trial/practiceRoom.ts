// One tab, two guests, no host credentials, network or persistent storage.
import type { Action, RoomTransport, Row } from './room';

type SharedRow = Omit<Row, 'mine' | 'liked' | 'likeCount'>;

export function createPracticeRoom() {
  let rev = 0;
  const posts = new Map<string, { row: SharedRow; owner: string; likes: Set<string> }>();
  const seen = new Set<string>();
  return (guest: string): RoomTransport => async (action: Action) => {
    if (action.op === 'post') {
      const id = guest + '-' + action.nonce;
      if (!seen.has(id)) {
        if (posts.size >= 100 || seen.size >= 500) throw new Error('429');
        const { message, emotion, authorName, positionX, positionY, bubbleColor } = action;
        if ((!message.trim() && !emotion) || !authorName.trim()) throw new Error('400');
        const row = { id, message: message.trim(), authorName, emotion, positionX, positionY,
          bubbleColor, createdAt: new Date().toISOString() };
        posts.set(id, { row, owner: guest, likes: new Set<string>() });
        seen.add(id);
        rev++;
      }
    } else if (action.op !== 'read') {
      const post = posts.get(action.id);
      if (!post) throw new Error('404');
      if (action.op === 'remove') {
        if (guest !== post.owner) throw new Error('403');
        posts.delete(action.id);
      } else if (!post.likes.delete(guest)) {
        post.likes.add(guest);
      }
      rev++;
    }
    return {
      rev,
      posts: Array.from(posts.values(), ({ row, owner, likes }) => ({
        ...row, mine: guest === owner, liked: likes.has(guest), likeCount: likes.size,
      })),
    };
  };
}
