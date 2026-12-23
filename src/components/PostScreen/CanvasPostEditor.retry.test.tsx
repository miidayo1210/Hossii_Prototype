// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CanvasPostEditor } from './CanvasPostEditor';

vi.mock('html-to-image', () => ({ toPng: vi.fn(async () => 'data:image/png;base64,AA==') }));
vi.mock('../../core/utils/imageStorageApi', () => ({
  uploadCanvasPostImage: vi.fn(async () => 'https://example.test/card.png'),
}));

const send = vi.fn();
const close = vi.fn();
const toast = vi.fn();
const sendingChange = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['x']) })));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  render(
    <CanvasPostEditor
      spaceId="s1"
      addHossii={send}
      onSendingChange={sendingChange}
      panelMode
      onClose={close}
      onGoToSpace={() => {}}
      onToast={toast}
      continuousPost={false}
    />,
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('フリー投稿の送信失敗', () => {
  it.each(['false', 'error'])('失敗 %s でカードを残し、成功表示を出さず、再送できる', async (kind) => {
    fireEvent.click(screen.getByText('テキストを追加'));
    fireEvent.change(screen.getByLabelText('選択中テキストの内容'), {
      target: { value: '夕焼けがきれい' },
    });

    let fail!: () => void;
    send
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve, reject) => {
            fail = () => (kind === 'false' ? resolve(false) : reject(new Error('offline')));
          }),
      )
      .mockResolvedValueOnce(true);

    fireEvent.click(screen.getByRole('button', { name: '気持ちを置く' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const button = screen.getByRole('button', { name: '送信中' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(sendingChange).toHaveBeenLastCalledWith(true);
    expect(toast).not.toHaveBeenCalled();
    expect(screen.getByText('夕焼けがきれい')).toBeTruthy();

    await act(async () => { fail(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 760)); });
    expect(screen.getByText('夕焼けがきれい')).toBeTruthy();
    expect(close).not.toHaveBeenCalled();
    expect(sendingChange).toHaveBeenLastCalledWith(false);
    expect(toast.mock.calls.some(([t]) => t.type === 'success')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '気持ちを置く' }));
    await waitFor(() => expect(screen.queryByText('夕焼けがきれい')).toBeNull());
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].message).toBe('夕焼けがきれい');
    expect(toast).toHaveBeenLastCalledWith({ message: '置いたよ！', type: 'success' });
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1), { timeout: 1500 });
  });
});
