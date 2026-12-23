// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../../core/contexts/AuthContext';
import { SelectedCommunityProvider } from '../../core/contexts/SelectedCommunityContext';
import { AdminNavigationProvider } from '../../core/contexts/AdminNavigationContext';
import { DisplayPrefsProvider } from '../../core/contexts/DisplayPrefsContext';
import { HossiiProvider } from '../../core/hooks/HossiiStoreProvider';
import { HossiiContext, useHossiiStore } from '../../core/hooks/useHossiiStore';
import { SpacePaneProvider } from '../../core/hooks/SpacePaneProvider';
import { PostScreen } from './PostScreen';

const send = vi.fn();
const close = vi.fn();
function TestPanel() {
  const store = useHossiiStore();
  return <HossiiContext.Provider value={{...store, addHossii:send}}>
    <SpacePaneProvider><PostScreen panelMode="side" onClose={close} /></SpacePaneProvider>
  </HossiiContext.Provider>;
}
beforeEach(()=>{
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({matches:false,addEventListener(){}, removeEventListener(){}}));
  vi.stubGlobal('ResizeObserver', class { observe(){} disconnect(){} unobserve(){} });
  vi.stubGlobal('requestAnimationFrame', (cb:FrameRequestCallback)=>setTimeout(()=>cb(0),0));
  vi.stubGlobal('cancelAnimationFrame',clearTimeout);
  render(<AuthProvider><SelectedCommunityProvider><AdminNavigationProvider>
    <DisplayPrefsProvider><HossiiProvider><TestPanel /></HossiiProvider></DisplayPrefsProvider>
  </AdminNavigationProvider></SelectedCommunityProvider></AuthProvider>);
});
afterEach(()=>{ cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); });
describe('ゲストの吹き出し投稿',()=>{
  it.each(['false','error'])('送信失敗 %s で閉じず、原文のまま再送できる',async (kind)=>{
    const text=await screen.findByPlaceholderText('なんでも書いてね…') as HTMLTextAreaElement;
    const message='田んぼに空が映っていた';
    fireEvent.change(text,{target:{value:message}});
    const submit=screen.getByRole('button',{name:/気持ちを置く/}) as HTMLButtonElement;
    await waitFor(()=>expect(submit.disabled).toBe(false));
    let fail!:()=>void;
    send.mockImplementationOnce(()=>new Promise<boolean>((resolve,reject)=>{
      fail=()=>kind==='false'?resolve(false):reject(Error('offline'));
    })).mockResolvedValueOnce(true);
    fireEvent.click(submit);
    expect(send).toHaveBeenCalledTimes(1);
    expect(text.value).toBe(message);
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    fireEvent.keyDown(window,{key:'Escape'});
    expect(send).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    await act(async()=>{fail()});
    await act(async()=>{await new Promise(r=>setTimeout(r,760))});
    expect(text.value).toBe(message);
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(submit);
    await waitFor(()=>expect(text.value).toBe(''));
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].message).toBe(message);
    await waitFor(()=>expect(close).toHaveBeenCalledTimes(1),{timeout:1500});
  });
});
