// @vitest-environment jsdom
import { expect, test } from 'vitest';
import scaffold from '../trial/practice.html?raw';

test('ふたり用の外枠がゲストを分け、切替時も入力を保持する', async () => {
  const markup = new DOMParser().parseFromString(scaffold,'text/html');
  markup.getElementById('images')!.textContent = '{}';
  markup.getElementById('guest-js')!.textContent = '';
  markup.getElementById('guest-css')!.textContent = '';
  document.body.innerHTML = markup.body.innerHTML;
  await import('../trial/practice');
  const panes = [...document.querySelectorAll('iframe')];
  expect(panes).toHaveLength(2);
  const [a,b] = panes.map(frame=>frame.contentWindow!);
  for (const guest of [a,b]) {
    expect(guest.document.querySelector('#root')).toBeTruthy();
    expect(guest.practiceRequest).toBeTypeOf('function');
  }
  a.sessionStorage.setItem('test','first');
  expect(b.sessionStorage.getItem('test')).toBeNull();
  expect(sessionStorage.getItem('test')).toBeNull();
  const buttons = document.querySelectorAll<HTMLButtonElement>('.choose');
  buttons[1].click();
  expect(document.querySelector('.guest.current iframe')).toBe(panes[1]);
  buttons[0].click();
  expect(document.querySelector('.guest.current iframe')).toBe(panes[0]);
  expect(a.sessionStorage.getItem('test')).toBe('first');
  await a.practiceRequest({op:'post',message:'風に揺れる葉',nonce:'one',authorName:'空'});
  expect((await b.practiceRequest({op:'read'})).posts[0]).toMatchObject({mine:false, message:'風に揺れる葉'});
  document.body.innerHTML = '';
});
