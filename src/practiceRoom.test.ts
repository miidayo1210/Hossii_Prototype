import { test, expect } from 'vitest';
import { createPracticeRoom } from '../trial/practiceRoom';

test('同じ端末の二人が同名でも、保存・♡・取り消しは各自の分だけ', async () => {
  const join = createPracticeRoom();
  const a = join('a'), b = join('b');
  const post = { op:'post', message:'日だまり', authorName:'空', nonce:'one' } as const;
  const first = await a(post);
  expect(await a(post)).toEqual(first);
  const id = first.posts[0].id;
  const two = await b(post);
  expect(two.posts.map(p=>p.mine)).toEqual([false,true]);
  expect((await b({op:'like', id})).posts[0].liked).toBe(true);
  expect((await a({op:'read'})).posts[0]).toMatchObject({mine:true, liked:false, likeCount:1});
  await expect(b({op:'remove',id})).rejects.toThrow('403');
  expect((await b({op:'like', id})).posts[0].likeCount).toBe(0);
  await a({op:'remove', id});
  expect((await a(post)).posts).toHaveLength(1);
  expect((await createPracticeRoom()('a')({op:'read'})).posts).toHaveLength(0);
});
