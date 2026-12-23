// @vitest-environment jsdom
import {cleanup,render,screen,fireEvent,waitFor,act,within} from '@testing-library/react';
import {afterEach,beforeEach,test,expect,vi} from 'vitest';
import {TrialApp} from '../trial/TrialApp';
import {configureTrial} from '../trial/settings';
import {createPracticeRoom} from '../trial/practiceRoom';
import {spawnSync} from 'node:child_process';
const calls:unknown[]=[];
const host='h'.repeat(32),guest='g'.repeat(32);
const fake=async(_path:string,init:RequestInit)=>{
  const h=init.headers as Record<string,string>;
  calls.push([h['X-Room'],h['X-Participant'],JSON.parse(String(init.body)),true]);
  const response=spawnSync('/usr/bin/python3',['-B','-c',`
import json,sys,secrets
sys.path.insert(0,'trial')
from serve import Room
room=Room(True)
room.host='h'*32
room.guest='g'*32
room.invitation='http://test/#'+room.guest
secrets.token_hex=lambda size:'p'+str(len(room.posts)+1)
for args in json.load(sys.stdin):
 status,data=room.call(*args)
print(json.dumps([status,data]))
`],{input:JSON.stringify(calls),encoding:'utf-8'});
  if(response.status!==0)throw Error(response.stderr);
  const [status,result]=JSON.parse(response.stdout);
  return {ok:status===200,status,json:async()=>result};
};
beforeEach(()=>{
  sessionStorage.clear();localStorage.clear();calls.length=0;configureTrial();
  vi.stubGlobal('fetch',fake);
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}}));
  vi.stubGlobal('ResizeObserver',class{observe(){} disconnect(){} unobserve(){}});
  vi.stubGlobal('IntersectionObserver',class{observe(){} disconnect(){} unobserve(){}});
  vi.stubGlobal('requestAnimationFrame',(cb:FrameRequestCallback)=>setTimeout(()=>cb(performance.now()),16));
  vi.stubGlobal('cancelAnimationFrame',clearTimeout);
  Element.prototype.scrollIntoView=()=>{};
});
afterEach(()=>{cleanup(); vi.unstubAllGlobals()});
async function button(label:RegExp|string){
 const b=await screen.findByRole('button',{name:label},{timeout:2000});
 await waitFor(()=>expect((b as HTMLButtonElement).disabled).toBe(false));
 fireEvent.click(b);
}
async function join(name:string){
 sessionStorage.clear();
 render(<TrialApp token={guest}/>);
 await button('ゲストとして参加');
 fireEvent.change(await screen.findByRole('textbox'),{target:{value:name}});
 await button('参加する');
 await screen.findByText(/みんなの発見/);
}
test('主催者の参加用QRと会場スクリーン',async()=>{
 render(<TrialApp token={host}/>);
 await screen.findByText('同じ Wi-Fi で読み取る');
 expect(document.querySelector('svg')).toBeTruthy();
 expect(screen.getByRole('link').getAttribute('href')).toBe('http://test/#'+guest);
 await button(/会場のスクリーン/);
 await screen.findByText('参加案内');
});
test('本体でゲスト参加、投稿、別の参加者が読んで反応、本人の手元に戻る',async()=>{
 await join('みかん');
 await button(/＋ ひとこと・気持ち/);
 const input=await screen.findByPlaceholderText('なんでも書いてね…');
 fireEvent.change(input,{target:{value:'雲の影が追い越していった'}});
 await button(/^気持ちを置く/);
 await screen.findByText(/みんなの発見.*1/);
 await act(async()=>{await new Promise(r=>setTimeout(r,850))});
 await screen.findByText('雲の影が追い越していった');
 const id=sessionStorage.getItem('trial.client')!;
 cleanup();
 await join('そら');
 await button(/みんなの発見/);
 expect(screen.getByRole('dialog',{name:'みんなの発見'}).textContent).toContain('雲の影が追い越していった');
 expect(screen.queryByText('自分の投稿を保存 ↓')).toBeNull();
 await button(/♡\s*0/);
 await screen.findByRole('button',{name:/♥\s*1/});
 cleanup();sessionStorage.setItem('trial.client',id);
 render(<TrialApp token={guest}/>);
 await button('ゲストとして参加');
 fireEvent.change(await screen.findByRole('textbox'),{target:{value:'みかん'}});
 await button('参加する');
 await button(/みんなの発見/);
 expect(screen.getByText('自分の投稿を保存 ↓')).toBeTruthy();
 expect(screen.getByRole('dialog',{name:'みんなの発見'}).textContent).toMatch(/♡\s*1/);
},12000);

test('メッセージがなくても気持ちだけを投稿できる',async()=>{
  await join('つき');
  await button(/＋ ひとこと・気持ち/);
  fireEvent.click(await screen.findByTitle('うれしい'));
  await button(/^気持ちを置く/);
  await screen.findByText(/みんなの発見.*1/);
  await button(/みんなの発見/);
  expect(screen.getByRole('dialog',{name:'みんなの発見'}).textContent).toContain('うれしい');
});

function portrait() {
  vi.stubGlobal('matchMedia', (query:string)=>({
    matches: query.includes('portrait') || query==='(max-width: 768px)',
    addEventListener(){},removeEventListener(){},addListener(){},removeListener(){},
  }));
}

test('初参加の案内は実際にある投稿ボタンだけを指す',async()=>{
  await join('みかん');
  await screen.findByRole('button',{name:/＋ ひとこと・気持ち/});
  expect(document.body.textContent).not.toContain('右上の「投稿する」');
  expect(document.body.textContent).not.toContain('ダブルクリックするか');
  expect(document.body.textContent).toContain('今日、ふと足を止めたものは？');
});

test('保存後に応答だけ失っても、再送まで本文と気持ちが残り、投稿は1件',async()=>{
  portrait();
  await join('ひかり');
  const receipts: {nonce:string; message:string; emotion:string}[]=[];
  let lose!:()=>void;
  vi.stubGlobal('fetch',async(path:string,init:RequestInit)=>{
    const action=JSON.parse(String(init.body));
    const response=await fake(path,init);
    if(action.op==='post'){
      receipts.push(action);
      if(receipts.length===1)await new Promise<void>((_,reject)=>{lose=()=>reject(new Error('response lost'))});
    }
    return response;
  });
  await button(/＋ ひとこと・気持ち/);
  const input=await screen.findByPlaceholderText('なんでも書いてね…') as HTMLTextAreaElement;
  const message='道のすきまに、すみれが咲いていた';
  fireEvent.change(input,{target:{value:message}});
  fireEvent.click(await screen.findByTitle('うれしい'));
  await button(/^気持ちを置く/);
  await waitFor(()=>expect(receipts).toHaveLength(1));
  fireEvent.keyDown(document,{code:'KeyN',ctrlKey:true});
  await act(async()=>{lose()});
  expect(input.isConnected).toBe(true);
  expect(input.value).toBe(message);
  await screen.findByText(/入力を残しました/);
  await button(/^気持ちを置く/);
  await waitFor(()=>expect(receipts).toHaveLength(2));
  expect(receipts[1]).toMatchObject({message,emotion:'joy',nonce:receipts[0].nonce});
  await waitFor(()=>expect(input.isConnected).toBe(false),{timeout:1600});
  await button(/みんなの発見.*1/);
  expect(document.querySelectorAll('.ht-sheet article')).toHaveLength(1);
},10000);

test.each([true,false])('一覧で押した♡が星の詳細と吹き出しにも反映される（縦画面 %s）',async(mobile)=>{
  if(mobile) portrait();
  else localStorage.setItem('hossii.presentationMode','custom');
  calls.push([guest,'a'.repeat(32),{op:'post',nonce:'b'.repeat(32),authorName:'ひかり',message:'木漏れ日'},false]);
  await join('空');
  await button(/みんなの発見.*1/);
  await button(/♡\s*0/);
  await screen.findByRole('button',{name:/♥\s*1/});
  await button(/^閉じる$/);
  if(mobile) await button(/^ひかり from/);
  const heart=await screen.findByRole('button',{name:'いいね'});
  expect(heart.textContent).toContain('❤️');
  expect(heart.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(heart);
  await waitFor(()=>expect(calls.filter(v=>(v as [string,string,{op:string}])[2].op==='like')).toHaveLength(2));
  if(mobile)await button('Close');
  await button(/みんなの発見/);
  await screen.findByRole('button',{name:/♡\s*0/});
},10000);

test('1台の二人が同時に参加し、投稿と♡がもう一方の画面に届く',async()=>{
  portrait();
  const network=vi.fn(()=>{throw new Error('通信不要')});
  vi.stubGlobal('fetch',network);
  const connect=createPracticeRoom();
  async function openGuest(guest:string) {
    const view=render(<TrialApp token="practice" localRoom={connect(guest)} />);
    const ui=within(view.container);
    fireEvent.click(await ui.findByRole('button',{name:'ゲストとして参加'}));
    fireEvent.change(await ui.findByRole('textbox'),{target:{value:guest}});
    fireEvent.click(await ui.findByRole('button',{name:'参加する'}));
    await ui.findByText(/みんなの発見/);
    return ui;
  }
  const a=await openGuest('なつ');
  const b=await openGuest('ふゆ');
  fireEvent.click(await a.findByRole('button',{name:/＋ ひとこと/}));
  const input=await a.findByPlaceholderText('なんでも書いてね…');
  expect(a.queryByRole('tab',{name:'フリー'})).toBeNull();
  expect(a.queryByText('写真を添付')).toBeNull();
  expect(a.queryByText('吹き出しの色')).toBeNull();
  fireEvent.change(input,{target:{value:'道に鳥の足跡'}});
  fireEvent.click(await a.findByRole('button',{name:/^気持ちを置く/}));
  fireEvent.click(await b.findByRole('button',{name:/みんなの発見.*1/},{timeout:4000}));
  expect(b.getByRole('dialog').textContent).toContain('道に鳥の足跡');
  expect(b.queryByText(/自分の投稿を保存/)).toBeNull();
  fireEvent.click(await b.findByRole('button',{name:/♡\s*0/}));
  await b.findByRole('button',{name:/♥\s*1/});
  fireEvent.click(await a.findByRole('button',{name:/みんなの発見.*1/}));
  await a.findByRole('button',{name:/♡\s*1/},{timeout:4000});
  expect(a.getByRole('dialog').textContent).toContain('自分の投稿を保存');
  expect(network).not.toHaveBeenCalled();
},12000);

test('投稿の上限に達したときは通信エラーと区別して本文を残す',async()=>{
  await join('月');
  await button(/＋ ひとこと・気持ち/);
  const input=await screen.findByPlaceholderText('なんでも書いてね…') as HTMLTextAreaElement;
  fireEvent.change(input,{target:{value:'月の光'}});
  vi.stubGlobal('fetch',async(path:string,init:RequestInit)=>
    JSON.parse(String(init.body)).op==='post' ? {ok:false,status:429} : fake(path,init));
  await button(/^気持ちを置く/);
  await screen.findByText(/会場は投稿の上限/);
  expect(input.value).toBe('月の光');
  expect(screen.queryByText(/再接続中/)).toBeNull();
});
